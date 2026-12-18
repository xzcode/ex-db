export interface TabIdentity{node:{id:string};pinned?:boolean}
export type TabCloseRange='others'|'left'|'right'|'all'
export function orderedTabs<T extends TabIdentity>(tabs:T[]):T[]{return [...tabs.filter(t=>t.pinned),...tabs.filter(t=>!t.pinned)]}
export function togglePinned<T extends TabIdentity>(tabs:T[],id:string):T[]{
 const item=tabs.find(t=>t.node.id===id);if(!item)return tabs
 // Preserve object identity: mounted editors must not be recreated.
 item.pinned=!item.pinned
 return orderedTabs(tabs)
}
export function moveWorkspaceTab<T extends TabIdentity>(tabs:T[],id:string,target:string):T[]{
 const from=tabs.findIndex(t=>t.node.id===id),to=tabs.findIndex(t=>t.node.id===target)
 if(from<0||to<0||from===to||!!tabs[from]!.pinned!==!!tabs[to]!.pinned)return tabs
 const out=[...tabs],item=out.splice(from,1)[0]!;out.splice(to,0,item);return out
}
export function closeTabRange<T extends TabIdentity>(tabs:T[],id:string,mode:TabCloseRange):T[]{
 const at=tabs.findIndex(t=>t.node.id===id)
 if(at<0)return []
 return tabs.filter((t,i)=>!t.pinned&&(mode==='all'||mode==='others'&&i!==at||mode==='left'&&i<at||mode==='right'&&i>at))
}
