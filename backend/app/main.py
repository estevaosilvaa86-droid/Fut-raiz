import os, secrets, hashlib
from sqlalchemy import Integer, text, JSON
from starlette.responses import JSONResponse
from datetime import datetime, timedelta, timezone
from typing import Literal
from fastapi import FastAPI, HTTPException, Request, Response, Depends
from fastapi.exceptions import RequestValidationError
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, ConfigDict, Field, HttpUrl, field_validator
from sqlalchemy import create_engine, String, Boolean, DateTime, select, delete
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column, Session
from pwdlib import PasswordHash
from contextlib import asynccontextmanager
from .logs import get_logger
from .migrate import migrate

engine = create_engine(os.environ['DATABASE_URL'], pool_pre_ping=True)
passwords = PasswordHash.recommended()
DUMMY_HASH = passwords.hash(secrets.token_urlsafe(16))  # iguala o tempo do login com usuário inexistente
log = get_logger()
class Base(DeclarativeBase): pass
class Player(Base):
    __tablename__='players'
    id: Mapped[int]=mapped_column(primary_key=True)
    name: Mapped[str]=mapped_column(String(100))
    nickname: Mapped[str]=mapped_column(String(60))
    position: Mapped[str]=mapped_column(String(10))
    photo: Mapped[str|None]=mapped_column(String(2048))
    active: Mapped[bool]=mapped_column(Boolean,default=True)
class Admin(Base):
    __tablename__='users'
    username: Mapped[str]=mapped_column(String(100),primary_key=True)
    password: Mapped[str]=mapped_column(String(500))
class Auth(Base):
    __tablename__='auth_sessions'
    token: Mapped[str]=mapped_column(String(64),primary_key=True)
    csrf: Mapped[str]=mapped_column(String(64))
    expires: Mapped[datetime]=mapped_column(DateTime(timezone=True))
    last_seen: Mapped[datetime|None]=mapped_column(DateTime(timezone=True))
class LoginAttempt(Base):
    __tablename__="login_attempts"
    key: Mapped[str]=mapped_column(String(64),primary_key=True)
    count: Mapped[int]=mapped_column(Integer)
    until: Mapped[datetime]=mapped_column(DateTime(timezone=True))
class AuditLog(Base):
    __tablename__='audit_log'
    id: Mapped[int]=mapped_column(primary_key=True)
    at: Mapped[datetime]=mapped_column(DateTime(timezone=True),index=True)
    actor: Mapped[str]=mapped_column(String(100))
    action: Mapped[str]=mapped_column(String(40),index=True)
    detail: Mapped[dict]=mapped_column(JSON)

class Login(BaseModel):
    model_config=ConfigDict(extra='forbid')
    username:str=Field(max_length=100)
    password:str=Field(max_length=256)
class PlayerInput(BaseModel):
    model_config=ConfigDict(extra='forbid')
    name:str=Field(min_length=1,max_length=100)
    nickname:str=Field(min_length=1,max_length=60)
    position:Literal['linha','goleiro']
    photo:HttpUrl|None=None
    active:bool=True
    @field_validator('photo')
    @classmethod
    def https_photo(cls,v):
        if v is not None and (v.scheme!='https' or len(str(v))>2048):
            raise ValueError('A foto precisa ser um endereço https:// com até 2048 caracteres')
        return v

def db():
    with Session(engine) as s: yield s

def digest(t): return hashlib.sha256(t.encode()).hexdigest()
def utc(value):
    return value.replace(tzinfo=timezone.utc) if value.tzinfo is None else value
def audit(s,action,actor=None,**detail):
    """Registra a ação na mesma transação da mudança; o commit fica com quem chamou."""
    actor=actor or os.environ['ADMIN_USER']
    s.add(AuditLog(at=datetime.now(timezone.utc),actor=actor,action=action,detail=detail))
    log.info(action,extra={'fields':{'actor':actor}})
SESSION_IDLE=timedelta(hours=2)  # sem uso por 2 h, a sessão cai mesmo antes das 12 h
def valid_session(request,s):
    a=s.get(Auth,digest(request.cookies.get('session','')))
    now=datetime.now(timezone.utc)
    if not a or utc(a.expires)<=now: return None
    return a if a.last_seen is None or now-utc(a.last_seen)<SESSION_IDLE else None
def auth(request:Request,s:Session=Depends(db)):
    a=valid_session(request,s)
    if not a: raise HTTPException(401,'Login necessário')
    if request.method not in ('GET','HEAD') and not secrets.compare_digest(a.csrf,request.headers.get('X-CSRF-Token','')): raise HTTPException(403,'CSRF inválido')
    now=datetime.now(timezone.utc)
    if a.last_seen is None or now-utc(a.last_seen)>timedelta(minutes=1):  # evita uma escrita por requisição
        a.last_seen=now;s.commit()
    return a
@asynccontextmanager
async def lifespan(app):
    migrate(engine)
    with Session(engine) as s:
        u=os.environ['ADMIN_USER']; p=os.environ['ADMIN_PASSWORD']
        if len(p)<12: raise RuntimeError('Senha admin precisa de 12 caracteres')
        existing=s.get(Admin,u)
        if not existing:
            s.add(Admin(username=u,password=passwords.hash(p)))
            s.execute(delete(Auth))
        elif not passwords.verify(p,existing.password):
            existing.password=passwords.hash(p)
            s.execute(delete(Auth))
        s.execute(delete(Admin).where(Admin.username!=u))
        s.commit()
    yield
production=os.getenv("APP_ENV")=="production"
if production and os.getenv("COOKIE_SECURE","true")!="true": raise RuntimeError("HTTPS cookie obrigatório")
app=FastAPI(lifespan=lifespan,docs_url=None if production else "/docs",redoc_url=None if production else "/redoc",openapi_url=None if production else "/openapi.json")
@app.exception_handler(RequestValidationError)
async def invalid_request(request,exc):
    # Nunca devolve o valor recebido: ele pode conter senha.
    errors=exc.errors()
    fields=sorted({'.'.join(str(p) for p in e['loc'][1:]) or 'corpo' for e in errors})
    custom=[e['msg'].removeprefix('Value error, ') for e in errors if e['type']=='value_error']
    return JSONResponse({'detail':custom[0] if custom else 'Dados inválidos','fields':fields},status_code=422)
@app.exception_handler(Exception)
async def internal_error(request,exc):
    log.error('erro_interno',exc_info=exc,extra={'fields':{'method':request.method,'path':request.url.path}})
    return JSONResponse({'detail':'Erro interno. Tente novamente.'},status_code=500)
@app.middleware('http')
async def headers(request,call_next):
    if request.method in ("POST","PUT","PATCH"):
        body=bytearray()
        async for chunk in request.stream():
            body.extend(chunk)
            if len(body)>65536: return JSONResponse({"detail":"Requisição muito grande"},status_code=413)
        request._body=bytes(body)
    r=await call_next(request)
    r.headers["X-Frame-Options"]="DENY"
    if production: r.headers["Strict-Transport-Security"]="max-age=31536000"
    r.headers['X-Content-Type-Options']='nosniff'
    r.headers['Referrer-Policy']='no-referrer'
    r.headers['Permissions-Policy']='camera=(), microphone=(), geolocation=(), payment=()'
    r.headers['Cross-Origin-Opener-Policy']='same-origin'
    r.headers['Content-Security-Policy']="default-src 'self'; img-src 'self' https:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'"
    if request.url.path.startswith('/api/'): r.headers['Cache-Control']='no-store'
    return r

LOGIN_WINDOW=timedelta(minutes=15)
FAILS_PER_IP=5      # depois disso, espera de 1, 2, 4, 8 e 15 minutos
FAILS_PER_USER=50   # teto contra tentativas espalhadas por muitos IPs
def client_ip(request):
    # No Render o proxy acrescenta o IP real no fim do X-Forwarded-For; o começo pode ser forjado.
    if os.getenv('TRUST_PROXY')=='true':
        forwarded=request.headers.get('x-forwarded-for','').split(',')[-1].strip()
        if forwarded: return forwarded
    return request.client.host if request.client else 'desconhecido'
def lock_seconds(s,key,limit,now):
    """Devolve (registro, segundos de bloqueio restantes) e limpa registros vencidos."""
    a=s.get(LoginAttempt,key)
    if a and utc(a.until)<=now-(LOGIN_WINDOW if a.count>=limit else timedelta(0)):
        s.delete(a);s.flush();a=None
    if a and a.count>=limit and utc(a.until)>now: return a,int((utc(a.until)-now).total_seconds())+1
    return a,0
def count_failure(s,key,a,limit,now,backoff):
    if not a: a=LoginAttempt(key=key,count=0,until=now);s.add(a)
    a.count+=1
    over=a.count-limit
    a.until=now+(timedelta(minutes=min(15,2**min(over,4))) if backoff and over>=0 else LOGIN_WINDOW)
@app.post('/api/login')
def login(data:Login,response:Response,request:Request,s:Session=Depends(db)):
    if engine.dialect.name=='postgresql':
        s.execute(text('SELECT pg_advisory_xact_lock(726202)'))
    now=datetime.now(timezone.utc); ip=client_ip(request)
    keys={'ip':digest(f'ip|{data.username}|{ip}'),'user':digest(f'user|{data.username}')}
    ip_row,ip_wait=lock_seconds(s,keys['ip'],FAILS_PER_IP,now)
    user_row,user_wait=lock_seconds(s,keys['user'],FAILS_PER_USER,now)
    wait=max(ip_wait,user_wait)
    if wait:
        s.commit()
        raise HTTPException(429,f'Muitas tentativas. Tente de novo em {max(1,round(wait/60))} min.',headers={'Retry-After':str(wait)})
    u=s.get(Admin,data.username)
    ok=passwords.verify(data.password,u.password if u else DUMMY_HASH) and u is not None
    if not ok:
        count_failure(s,keys['ip'],ip_row,FAILS_PER_IP,now,backoff=True)
        count_failure(s,keys['user'],user_row,FAILS_PER_USER,now,backoff=False)
        audit(s,'login.falhou',actor='visitante',ip=ip)
        s.commit()
        raise HTTPException(401,'Credenciais inválidas')
    for row in (ip_row,user_row):
        if row: s.delete(row)
    old=request.cookies.get('session')
    if old: s.execute(delete(Auth).where(Auth.token==digest(old)))
    t=secrets.token_urlsafe(32); c=secrets.token_hex(32)
    s.execute(delete(Auth).where(Auth.expires<=now))
    s.add(Auth(token=digest(t),csrf=c,expires=now+timedelta(hours=12),last_seen=now))
    audit(s,'login',actor=u.username,ip=ip)
    s.commit()
    response.set_cookie('session',t,httponly=True,secure=os.getenv('COOKIE_SECURE','true')=='true',samesite='strict',max_age=43200)
    return {'csrf':c}
@app.get('/api/me')
def me(a:Auth=Depends(auth)): return {'csrf':a.csrf}
@app.get('/api/health',include_in_schema=False)
def health(s:Session=Depends(db)):
    s.execute(text('SELECT 1'))
    return {'status':'ok'}
@app.post('/api/logout')
def logout(response:Response,a:Auth=Depends(auth),s:Session=Depends(db)):
    s.delete(a);audit(s,'logout');s.commit();response.delete_cookie('session');return {'ok':True}
def serialize(p): return {k:getattr(p,k) for k in ('id','name','nickname','position','photo','active')}
@app.get('/api/players')
def players(request:Request,s:Session=Depends(db)):
    private=valid_session(request,s) is not None
    rows=[serialize(p) for p in s.scalars(select(Player).order_by(Player.nickname))]
    if not private:
        for row in rows:
            row['name']=row['nickname']  # nome completo é privado; a foto é pública
    return rows
def values(data):
    v=data.model_dump();v['name']=v['name'].strip();v['nickname']=v['nickname'].strip()
    if not v['name'] or not v['nickname']: raise HTTPException(422,'Nome e apelido obrigatórios')
    v['photo']=str(v['photo']) if v['photo'] else None
    return v
@app.post('/api/players',status_code=201)
def create(data:PlayerInput,a:Auth=Depends(auth),s:Session=Depends(db)):
    p=Player(**values(data));s.add(p);s.flush()
    audit(s,'jogador.criar',player=p.id)
    s.commit();s.refresh(p);return serialize(p)
@app.put('/api/players/{id}')
def update(id:int,data:PlayerInput,a:Auth=Depends(auth),s:Session=Depends(db)):
    p=s.get(Player,id)
    if not p: raise HTTPException(404,'Jogador não encontrado')
    before=serialize(p)
    for k,v in values(data).items(): setattr(p,k,v)
    audit(s,'jogador.editar',player=id,before=before)
    s.commit();s.refresh(p);return serialize(p)
from .live import install
install(app, Base, Player, db, auth, audit, serialize)
app.mount('/',StaticFiles(directory='frontend',html=True),name='frontend')
