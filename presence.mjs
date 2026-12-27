// SPDX-License-Identifier: GPL-3.0-only
export const idleMs=95000
export function participants(connections){
 const people=new Map()
 for(const c of connections){
  const key=c.guest?c.person:'host'
  const old=people.get(key)
  if(old&&((old.admin&&!c.admin)||(old.admin===c.admin&&old.sample>(c.sample||0))))continue
  const age=Date.now()-(c.sample||c.last||Date.now())
  const ms=age>11000?null:c.ms
  const level=ms==null?0:c.missed||ms>=350||c.jitter>=180?1:ms>=180||c.jitter>=90?2:ms>=90||c.jitter>=45?3:4
  people.set(key,{name:c.name,admin:c.admin,ms,level,sample:c.sample||0})
 }
 return [...people.values()].map(({sample,...row})=>row)
}
export function fits(connections,person,limit){
 const guests=[...connections].filter(c=>c.guest)
 const tabs=guests.filter(c=>c.person===person).length
 return tabs?tabs<4:new Set(guests.map(c=>c.person)).size<limit
}
export function expire(clients,now){
 for(const [response,c] of clients)if(now-c.last>idleMs)response.destroy()
}
