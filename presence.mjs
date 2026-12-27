// SPDX-License-Identifier: GPL-3.0-only
export const idleMs=95000
export function participants(connections){
 const people=new Map()
 for(const c of connections){
  const key=c.guest?c.person:'host'
  if(!people.has(key)||c.admin)people.set(key,{name:c.name,admin:c.admin})
 }
 return [...people.values()]
}
export function fits(connections,person,limit){
 const guests=[...connections].filter(c=>c.guest)
 const tabs=guests.filter(c=>c.person===person).length
 return tabs?tabs<4:new Set(guests.map(c=>c.person)).size<limit
}
export function expire(clients,now){
 for(const [response,c] of clients)if(now-c.last>idleMs)response.destroy()
}
