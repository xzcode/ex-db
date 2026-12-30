// Coordinates are physical CSS pixels. Placement names are logical edges.
export interface PopupRect{left:number;right:number;top:number;bottom:number}
export interface PopupSize{width:number;height:number}
export function popupPlacement(anchor:PopupRect,popup:PopupSize,viewport:PopupSize,placement:'start'|'end'='start',rtl=false,margin=8,gap=5){
 const maxLeft=Math.max(margin,viewport.width-popup.width-margin)
 const maxTop=Math.max(margin,viewport.height-popup.height-margin)
 const alignRight=(placement==='end')!==rtl
 const preferred=alignRight?anchor.right-popup.width:anchor.left
 const below=anchor.bottom+gap,above=anchor.top-popup.height-gap
 const useBelow=below<=maxTop||above<margin&&viewport.height-anchor.bottom>=anchor.top
 return {left:Math.max(margin,Math.min(preferred,maxLeft)),top:Math.max(margin,Math.min(useBelow?below:above,maxTop))}
}
