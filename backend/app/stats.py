from datetime import datetime
from zoneinfo import ZoneInfo

def calculate(nights, players, period, today):
    rows={p['id']:{**p,'games':0,'wins':0,'goals':0,'assists':0,'conceded':0,'clean':0,'xp':0,'yellow':0,'red':0} for p in players}
    for night in nights:
        date=datetime.fromisoformat(night['date']).astimezone(ZoneInfo('America/Manaus')).date()
        if period=='month' and (date.year,date.month)!=(today.year,today.month): continue
        if period=='year' and date.year!=today.year: continue
        for p in night['players']:
            rows.setdefault(p['id'],{**p,'nickname':p['name'],'games':0,'wins':0,'goals':0,'assists':0,'conceded':0,'clean':0,'xp':0,'yellow':0,'red':0})
        teams={t['id']:t['players'] for t in night['teams']}
        for m in night['matches']:
            if m['status']!='finished': continue
            a,b=m['teams']; score={i:sum(e['team']==i for e in m['events']) for i in (a,b)}
            for i,j in ((a,b),(b,a)):
                for pid in teams[i]:
                    r=rows[pid];r['games']+=1
                    if score[i]>score[j]:r['wins']+=1
                    if r['position']=='goleiro':
                        r['conceded']+=score[j];r['clean']+=int(score[j]==0)
            for e in m['events']:
                if not e['own']:
                    rows[e['author']]['goals']+=1
                    if e['assist'] is not None:rows[e['assist']]['assists']+=1
            for c in m.get('cards',[]):
                rows[c['player']][c['color']]+=1
    for r in rows.values():
        r['xp']=30*r['goals']+20*r['assists']+10*r['wins']
        r['level']=next(name for threshold,name in [(3000,'Lenda'),(1500,'Diamante'),(800,'Ouro'),(300,'Prata'),(0,'Bronze')] if r['xp']>=threshold)
        r['average']=r['conceded']/r['games'] if r['games'] else None
    return list(rows.values())
