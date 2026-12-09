from datetime import datetime
from zoneinfo import ZoneInfo
from .stats import calculate

def build_profile(pid, players, nights):
    today=datetime.now(ZoneInfo('America/Manaus')).date()
    rows=calculate(nights,players,'all',today)
    row=next(r for r in rows if r['id']==pid)
    ranked=sorted((r for r in rows if r['games']),key=lambda r:(-r['xp'],r['nickname']))
    rank=next((i for i,r in enumerate(ranked,1) if r['id']==pid),None)
    history=[]; xp=0; draws=0; losses=0
    for n in nights:
        teams={t['id']:t for t in n['teams']}
        for i,m in enumerate(n['matches'],1):
            if m['status']!='finished': continue
            a,b=m['teams']
            own=next((t for t in (a,b) if pid in teams[t]['players']),None)
            if own is None: continue
            other=b if own==a else a
            gf=sum(e['team']==own for e in m['events']);ga=sum(e['team']==other for e in m['events'])
            g=sum(not e['own'] and e['author']==pid for e in m['events']); assists=sum(not e['own'] and e['assist']==pid for e in m['events'])
            draws+=gf==ga;losses+=gf<ga
            earned=30*g+20*assists+10*(gf>ga);xp+=earned
            history.append(dict(night=n['id'],date=n['date'],match=i,team=teams[own]['name'],opponent=teams[other]['name'],gf=gf,ga=ga,goals=g,assists=assists,xp=earned,total_xp=xp,result='Vitória' if gf>ga else 'Derrota' if gf<ga else 'Empate'))
    return {**row,'rank':rank,'draws':draws,'losses':losses,'win_rate':100*row['wins']/row['games'] if row['games'] else 0,'history':history[::-1]}
