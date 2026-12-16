from datetime import datetime, timezone
import random, copy, math, hashlib, json
from fastapi import HTTPException, Depends
from fastapi.responses import JSONResponse
from sqlalchemy import select, Integer, JSON
from sqlalchemy.orm import Mapped, mapped_column, Session
from pydantic import BaseModel, Field, ConfigDict, StrictInt, StrictBool, model_validator
from uuid import UUID
from typing import Literal

LINE_PLAYERS = 5
TEAM_SIZE = LINE_PLAYERS + 1

def install(app, Base, Player, db, auth, audit, serialize):
    class Night(Base):
        __tablename__='futsal_nights'
        id: Mapped[int]=mapped_column(primary_key=True)
        data: Mapped[dict]=mapped_column(JSON)
    class Command(BaseModel):
        action: Literal['create','teams','next','start','pause','resume','end','goal','edit','undo','card','uncard','close','expire']
        model_config=ConfigDict(extra="forbid")
        version:StrictInt=Field(default=0, ge=0, le=2147483647)
        night_id:StrictInt|None=Field(default=None, ge=1)
        command_id:str|None=Field(default=None, max_length=80)
        at:float|None=Field(default=None, allow_inf_nan=False)
        payload:dict=Field(default_factory=dict)
        @model_validator(mode='after')
        def validate_command(self):
            allowed={'create':{'players'},'teams':{'groups'},'next':{'teams'},'goal':{'team','author','assist','own','index'},'edit':{'team','author','assist','own','index'},'undo':{'index'},'card':{'team','player','color'},'uncard':{'index'}}
            if set(self.payload)-allowed.get(self.action,set()):
                raise ValueError('Campos de comando desconhecidos')
            if self.action not in ('create','teams'):
                if self.night_id is None or self.command_id is None or self.at is None:
                    raise ValueError('Identificação e horário obrigatórios')
                if str(UUID(self.command_id))!=self.command_id:
                    raise ValueError('Identificador inválido')
            elif self.at is not None or self.command_id is not None:
                raise ValueError('Configuração exige conexão')
            return self

    def fail(msg): raise HTTPException(409,msg)
    def now(): return datetime.now(timezone.utc).timestamp()
    def elapsed(m, at=None): return min(420,m['elapsed']+(max(0,(now() if at is None else at)-m['since']) if m['status']=='running' else 0))
    def finish(m,reason,at=None):
        m['elapsed']=elapsed(m,at);m['since']=None;m['status']='finished';m['reason']=reason
    def score(m): return [sum(e['team']==i for e in m['events']) for i in m['teams']]
    def reconcile(d,at=None):
        m=d['matches'][-1] if d['matches'] else None
        if m and m['status']=='running' and elapsed(m,at)>=420: finish(m,'time',at);return True
        return False
    def expelled(m): return {c['player'] for c in m.get('cards',[]) if c['color']=='red'}
    def make_card(d,m,p,at):
        team=p.get('team');player=p.get('player');color=p.get('color')
        members={t['id']:t['players'] for t in d['teams']}
        if type(team)!=int or team not in m['teams'] or type(player)!=int or player not in members[team] or color not in ('yellow','red'):fail('Cartão inválido')
        if player in expelled(m):fail('Jogador já expulso')
        second_yellow=color=='yellow' and any(c['player']==player for c in m.get('cards',[]))
        return {'team':team,'player':player,'color':'red' if second_yellow else color,'second_yellow':second_yellow,'second':int(elapsed(m,at))}
    def current(s,lock=False):
        q=select(Night).order_by(Night.id.desc()).limit(1)
        return s.scalar(q.with_for_update() if lock else q)
    def public(d): return {k:v for k,v in d.items() if k not in ('_receipts','_last_at')}
    @app.get('/api/live')
    def read(s:Session=Depends(db)):
        n=current(s)
        if not n:return None
        d=copy.deepcopy(n.data)
        projected=reconcile(d)  # Projection only; offline commands can still replay.
        return {**public(d),'id':n.id,'server_time':now(),'expiry_pending':projected}
    @app.get('/api/nights')
    def history(s:Session=Depends(db)):
        return [{'id':n.id,**public(n.data)} for n in s.scalars(select(Night).order_by(Night.id.desc()))]
    @app.get('/api/rankings')
    def rankings(period:Literal['night','month','year','all']='all',s:Session=Depends(db)):
        from .stats import calculate
        from zoneinfo import ZoneInfo
        nights=[n.data for n in s.scalars(select(Night).order_by(Night.id.desc()))]
        players=[{'id':p.id,'nickname':p.nickname,'position':p.position} for p in s.scalars(select(Player))]
        today=datetime.now(ZoneInfo('America/Manaus')).date()
        lifetime=calculate(nights,players,'all',today)
        levels={r['id']:r['level'] for r in lifetime}
        rows=calculate(nights[:1] if period=='night' else nights,players,period,today)
        for r in rows:r['level']=levels[r['id']]
        return {'players':rows,'minimum_keeper_games':2 if period=='night' else 5}
    @app.get('/api/players/{player_id}/profile')
    def profile(player_id:int,s:Session=Depends(db)):
        from .profiles import build_profile
        player=s.get(Player,player_id)
        if not player: raise HTTPException(404,'Jogador não encontrado')
        players=[{k:getattr(p,k) for k in ('id','name','nickname','position','photo','active')} for p in s.scalars(select(Player))]
        for row in players:
            row['name']=row['nickname']  # nome completo é privado; a foto é pública
        nights=[{'id':n.id,**public(n.data)} for n in s.scalars(select(Night).order_by(Night.id))]
        return build_profile(player_id,players,nights)
    @app.post('/api/live')
    def command(c:Command,s:Session=Depends(db),a=Depends(auth)):
        # Serialize creation and all mutations, including concurrent administrators.
        from sqlalchemy import text
        if s.bind.dialect.name=='postgresql':
            s.execute(text('SELECT pg_advisory_xact_lock(726201)'))
        n=current(s,True);p=c.payload;act=c.action
        if act=='create':
            if n and not n.data['closed']:fail('Encerre a noite anterior')
            if c.version!=(n.data['version'] if n else 0):fail('Estado desatualizado')
            ids=p.get('players',[])
            if not isinstance(ids,list) or len(ids)>100 or any(type(i)!=int or not 1<=i<=2147483647 for i in ids) or len(set(ids))!=len(ids):fail('Presença inválida')
            roster=[{'id':x.id,'name':x.nickname,'position':x.position} for x in s.scalars(select(Player).where(Player.active==True,Player.id.in_(ids)))]
            if len(roster)!=len(ids):fail('Selecione apenas jogadores ativos')
            if (sum(x['position']=='goleiro' for x in roster)<2 or
                    sum(x['position']=='linha' for x in roster)<2*LINE_PLAYERS):
                fail('Selecione pelo menos 2 goleiros e 10 jogadores de linha')
            d={'date':datetime.now(timezone.utc).isoformat(),'players':roster,'teams':[],'queue':[],'matches':[],'closed':False,'version':1};n=Night(data=d);s.add(n);s.flush()
            audit(s,'noite.criar',night=n.id,players=ids)
            s.commit();return {**d,'id':n.id,'server_time':now()}
        if not n:fail('Crie uma noite')
        d=copy.deepcopy(n.data)
        if c.night_id is not None and c.night_id!=n.id:fail('A noite mudou; preserve os registros locais')
        receipts=d.setdefault('_receipts',{})
        fingerprint=hashlib.sha256(json.dumps(c.model_dump(),sort_keys=True).encode()).hexdigest()
        if c.command_id in receipts:
            if receipts[c.command_id]!=fingerprint:fail('Identificador reutilizado')
            return {**public(d),'id':n.id,'server_time':now()}
        at=now() if c.at is None else c.at
        if not math.isfinite(at) or at<now()-43200 or at>now()+5:fail('Horário do comando inválido')
        if at<d.get('_last_at',datetime.fromisoformat(d['date']).timestamp()):fail('Comando anterior ao último registro')
        if c.version!=d['version']:fail('Estado atualizado por outro comando. Tente novamente.')
        if d['closed']:fail('Noite encerrada')
        reconcile(d,at)
        m=d['matches'][-1] if d['matches'] else None
        roster={x['id']:x for x in d['players']}
        if act=='teams':
            if m:fail('Times já utilizados')
            if c.at is not None:fail('Configuração exige conexão')
            groups=p.get('groups')
            if groups is None:
                g=[i for i,x in roster.items() if x['position']=='goleiro'];l=[i for i,x in roster.items() if x['position']=='linha'];random.shuffle(g);random.shuffle(l)
                count=min(len(g),len(l)//LINE_PLAYERS)
                groups=[[g[i],*l[i*LINE_PLAYERS:(i+1)*LINE_PLAYERS]] for i in range(count)]
            if not isinstance(groups,list) or len(groups)<2:fail('São necessários dois times completos')
            used=set()
            for group in groups:
                if not isinstance(group,list) or len(group)!=TEAM_SIZE or any(type(i)!=int or i not in roster or i in used for i in group) or len(set(group))!=TEAM_SIZE:fail('Escalação inválida ou repetida')
                positions=[roster[i]['position'] for i in group]
                if positions.count('goleiro')!=1 or positions.count('linha')!=LINE_PLAYERS:
                    fail('Cada time precisa de 1 goleiro e 5 jogadores de linha')
                used.update(group)
            d['teams']=[{'id':i+1,'name':f'Time {i+1}','players':g} for i,g in enumerate(groups)];d['queue']=[t['id'] for t in d['teams']]
        elif act=='next':
            if m and m['status']!='finished':fail('Encerre a partida atual')
            pair=p.get('teams')
            available=d['queue']+(m['teams'] if m else [])
            if (not isinstance(pair,list) or len(pair)!=2 or pair[0]==pair[1]
                    or any(type(i)!=int or i not in available for i in pair)):
                fail('Escolha dois times diferentes')
            if len(d['matches'])>=200:fail('Limite de partidas por noite atingido')
            d['matches'].append({'teams':pair,'events':[],'cards':[],'status':'ready','elapsed':0,'since':None,'reason':None});d['queue']=[i for i in available if i not in pair]
        elif act=='close':
            if m and m['status']!='finished':fail('Encerre a partida primeiro')
            d['closed']=True
        else:
            if not m:fail('Crie uma partida')
            st=m['status']
            if act in ('start','resume'):
                if st!=('ready' if act=='start' else 'paused'):fail('Estado inválido')
                m['status']='running';m['since']=at
            elif act=='pause':
                if st!='running':fail('Partida não está em andamento')
                m['elapsed']=elapsed(m,at);m['since']=None;m['status']='paused'
            elif act=='expire':
                if st!='finished' or m['reason']!='time':fail('Tempo ainda não encerrado')
            elif act=='end':
                if st not in ('running','paused'):fail('Estado inválido')
                finish(m,'manual',at)
            elif act=='card':
                if st not in ('running','paused'):fail('Inicie a partida para dar cartão')
                card=make_card(d,m,p,at)
                m.setdefault('cards',[]).append(card);p={**p,'recorded':card['color']}
            elif act=='uncard':
                cards=m.get('cards',[]);idx=p.get('index')
                if type(idx)!=int or not 0<=idx<len(cards):fail('Cartão inexistente')
                p={**p,'removed':cards.pop(idx)}
            elif act in ('goal','edit','undo'):
                if act=='goal' and st!='running':fail('Inicie ou retome a partida')
                idx=p.get('index',len(m['events'])-1)
                if act!='goal' and (type(idx)!=int or not 0<=idx<len(m['events'])):fail('Lance inexistente')
                if act=='undo':p={**p,'removed':m['events'].pop(idx)}
                else:
                    team=p.get('team');author=p.get('author');assist=p.get('assist');own=p.get('own',False)
                    if type(team)!=int or team not in m['teams'] or type(author)!=int or type(own)!=bool or (assist is not None and type(assist)!=int):fail('Gol inválido')
                    members={t['id']:t['players'] for t in d['teams']};other=next(i for i in m['teams'] if i!=team)
                    if author not in members[other if own else team] or (assist is not None and (own or assist==author or assist not in members[team])):fail('Autor ou assistência inválidos')
                    if act=='goal' and {author,assist}&expelled(m):fail('Jogador expulso não participa do lance')
                    e={'team':team,'author':author,'assist':assist,'own':own,'second':int(elapsed(m,at)) if act=='goal' else m['events'][idx]['second']}
                    if act=='goal':m['events'].append(e)
                    else:m['events'][idx]=e
                if max(score(m))>2:fail('Placar excede dois gols')
                if max(score(m))==2:finish(m,'goals',at)
                elif st=='finished' and m['reason']=='goals':m['status']='paused';m['reason']=None
        d['version']+=1;d['_last_at']=at
        audit(s,'partida.'+act,night=n.id,match=len(d['matches']),payload=p)
        if c.command_id:
            if len(receipts)>=5000:fail('Limite de comandos por noite atingido')
            receipts[c.command_id]=fingerprint
        n.data=d;s.commit();return {**public(d),'id':n.id,'server_time':now()}

    class HistoryChange(BaseModel):
        model_config=ConfigDict(extra='forbid')
        version:StrictInt=Field(ge=1)
        match:StrictInt=Field(ge=0)
        action:Literal['edit','undo','goal','delete']
        index:StrictInt|None=None
        team:StrictInt|None=None
        author:StrictInt|None=None
        assist:StrictInt|None=None
        own:StrictBool=False

    @app.post('/api/admin/history/{night_id}')
    def change_history(night_id:int,c:HistoryChange,s:Session=Depends(db),a=Depends(auth)):
        from sqlalchemy import text
        if s.bind.dialect.name=='postgresql':
            s.execute(text('SELECT pg_advisory_xact_lock(726201)'))
        n=s.get(Night,night_id)
        if not n: raise HTTPException(404,'Noite não encontrada')
        d=copy.deepcopy(n.data)
        if not d['closed'] or d['version']!=c.version: fail('Noite aberta ou versão desatualizada')
        if not 0<=c.match<len(d['matches']): fail('Partida inexistente')
        m=d['matches'][c.match]
        if m['status']!='finished': fail('Partida não encerrada')
        audit(s,'historico.'+c.action,night=night_id,match=c.match,change=c.model_dump(),before=copy.deepcopy(m))
        if c.action=='delete': d['matches'].pop(c.match)
        else:
            events=m['events']
            if c.action!='goal' and (c.index is None or not 0<=c.index<len(events)): fail('Lance inexistente')
            if c.action=='undo': events.pop(c.index)
            else:
                members={t['id']:t['players'] for t in d['teams']}
                if c.team not in m['teams']: fail('Time inválido')
                other=next(i for i in m['teams'] if i!=c.team)
                if c.author not in members[other if c.own else c.team] or (c.assist is not None and (c.own or c.assist==c.author or c.assist not in members[c.team])): fail('Autor ou assistência inválidos')
                e=dict(team=c.team,author=c.author,assist=c.assist,own=c.own,second=int(m['elapsed']) if c.action=='goal' else events[c.index]['second'])
                if c.action=='goal': events.append(e)
                else: events[c.index]=e
            if max(score(m))>2: fail('Placar excede dois gols')
            m['reason']='goals' if max(score(m))==2 else 'manual'
        d['version']+=1
        n.data=d;s.commit();return {'ok':True}

    class ResetHistory(BaseModel):
        model_config=ConfigDict(extra='forbid')
        confirmation:Literal['ZERAR']
        versions:dict[str,StrictInt]

    @app.post('/api/admin/reset')
    def reset_history(c:ResetHistory,s:Session=Depends(db),a=Depends(auth)):
        from sqlalchemy import text
        if s.bind.dialect.name=='postgresql':
            s.execute(text('SELECT pg_advisory_xact_lock(726201)'))
        nights=list(s.scalars(select(Night)))
        if any(not n.data['closed'] for n in nights): fail('Encerre a noite atual primeiro')
        if c.versions!={str(n.id):n.data['version'] for n in nights}: fail('Histórico mudou. Atualize a página')
        audit(s,'temporada.zerar',backup=[{'id':n.id,'data':n.data} for n in nights])  # cópia para restaurar
        for n in nights:s.delete(n)
        s.commit();return {'ok':True}

    @app.get('/api/admin/export')
    def export(s:Session=Depends(db),a=Depends(auth)):
        data={'exported_at':datetime.now(timezone.utc).isoformat(),
              'players':[serialize(p) for p in s.scalars(select(Player).order_by(Player.id))],
              'nights':[{'id':n.id,'data':n.data} for n in s.scalars(select(Night).order_by(Night.id))]}
        name=f"fut-raiz-{datetime.now(timezone.utc):%Y-%m-%d}.json"
        return JSONResponse(data,headers={'Content-Disposition':f'attachment; filename="{name}"'})
