import os, secrets, hashlib, logging
from sqlalchemy import Integer, text
from starlette.responses import JSONResponse
from datetime import datetime, timedelta, timezone
from typing import Literal
from fastapi import FastAPI, HTTPException, Request, Response, Depends
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field, HttpUrl
from sqlalchemy import create_engine, String, Boolean, DateTime, select, delete
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column, Session
from pwdlib import PasswordHash
from contextlib import asynccontextmanager

engine = create_engine(os.environ['DATABASE_URL'], pool_pre_ping=True)
passwords = PasswordHash.recommended()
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
class LoginAttempt(Base):
    __tablename__="login_attempts"
    key: Mapped[str]=mapped_column(String(64),primary_key=True)
    count: Mapped[int]=mapped_column(Integer)
    until: Mapped[datetime]=mapped_column(DateTime(timezone=True))

class Login(BaseModel):
    username:str=Field(max_length=100)
    password:str=Field(max_length=256)
class PlayerInput(BaseModel):
    name:str=Field(min_length=1,max_length=100)
    nickname:str=Field(min_length=1,max_length=60)
    position:Literal['linha','goleiro']
    photo:HttpUrl|None=None
    active:bool=True

def db():
    with Session(engine) as s: yield s

def digest(t): return hashlib.sha256(t.encode()).hexdigest()
def utc(value):
    return value.replace(tzinfo=timezone.utc) if value.tzinfo is None else value
def auth(request:Request,s:Session=Depends(db)):
    a=s.get(Auth,digest(request.cookies.get('session','')))
    if not a: raise HTTPException(401,'Login necessário')
    if utc(a.expires)<=datetime.now(timezone.utc):
        s.delete(a)
        s.commit()
        raise HTTPException(401,'Login necessário')
    if request.method not in ('GET','HEAD') and not secrets.compare_digest(a.csrf,request.headers.get('X-CSRF-Token','')): raise HTTPException(403,'CSRF inválido')
    return a
@asynccontextmanager
async def lifespan(app):
    Base.metadata.create_all(engine)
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
    r.headers['Content-Security-Policy']="default-src 'self'; img-src 'self' https:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'"
    if request.url.path.startswith('/api/'): r.headers['Cache-Control']='no-store'
    return r
@app.post('/api/login')
def login(data:Login,response:Response,request:Request,s:Session=Depends(db)):
    # Global account-independent limit also works behind a shared proxy.
    if engine.dialect.name=='postgresql':
        s.execute(text('SELECT pg_advisory_xact_lock(726202)'))
    now=datetime.now(timezone.utc)
    key=digest('global-login')
    attempt=s.get(LoginAttempt,key)
    if attempt and attempt.until<=now: s.delete(attempt);s.flush();attempt=None
    if attempt and attempt.count>=10: raise HTTPException(429,'Muitas tentativas. Aguarde 15 minutos',headers={'Retry-After':str(max(1,int((attempt.until-now).total_seconds())))})
    u=s.get(Admin,data.username)
    if not u or not passwords.verify(data.password,u.password):
        if attempt: attempt.count+=1
        else: s.add(LoginAttempt(key=key,count=1,until=now+timedelta(minutes=15)))
        s.commit()
        logging.getLogger('fut-raiz').warning('Falha de autenticação')
        raise HTTPException(401,'Credenciais inválidas')
    if attempt: s.delete(attempt)
    old=request.cookies.get('session')
    if old: s.execute(delete(Auth).where(Auth.token==digest(old)))
    t=secrets.token_urlsafe(32); c=secrets.token_hex(32)
    s.execute(delete(Auth).where(Auth.expires<=datetime.now(timezone.utc)))
    s.add(Auth(token=digest(t),csrf=c,expires=datetime.now(timezone.utc)+timedelta(hours=12)));s.commit()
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
    s.delete(a);s.commit();response.delete_cookie('session');return {'ok':True}
def serialize(p): return {k:getattr(p,k) for k in ('id','name','nickname','position','photo','active')}
@app.get('/api/players')
def players(request:Request,s:Session=Depends(db)):
    session=s.get(Auth,digest(request.cookies.get('session','')))
    private=bool(session and utc(session.expires)>datetime.now(timezone.utc))
    rows=[serialize(p) for p in s.scalars(select(Player).order_by(Player.nickname))]
    if not private:
        for row in rows:
            row['name']=row['nickname']
            if os.getenv('PUBLIC_PHOTOS','false')!='true': row['photo']=None
    return rows
def values(data):
    v=data.model_dump();v['name']=v['name'].strip();v['nickname']=v['nickname'].strip()
    if not v['name'] or not v['nickname']: raise HTTPException(422,'Nome e apelido obrigatórios')
    v['photo']=str(v['photo']) if v['photo'] else None
    return v
@app.post('/api/players',status_code=201)
def create(data:PlayerInput,a:Auth=Depends(auth),s:Session=Depends(db)):
    p=Player(**values(data));s.add(p);s.commit();s.refresh(p);return serialize(p)
@app.put('/api/players/{id}')
def update(id:int,data:PlayerInput,a:Auth=Depends(auth),s:Session=Depends(db)):
    p=s.get(Player,id)
    if not p: raise HTTPException(404,'Jogador não encontrado')
    for k,v in values(data).items(): setattr(p,k,v)
    s.commit();s.refresh(p);return serialize(p)
from .live import install
install(app, Base, Player, db, auth)
app.mount('/',StaticFiles(directory='frontend',html=True),name='frontend')
