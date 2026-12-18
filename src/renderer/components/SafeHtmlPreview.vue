<script lang="ts">
import {defineComponent,h,type VNodeChild} from 'vue'
const allowed=new Set('div span p b strong i em u s del mark small sub sup h1 h2 h3 h4 h5 h6 blockquote pre code ul ol li dl dt dd table thead tbody tfoot tr th td caption hr br section article header footer main figure figcaption details summary a'.split(' '))
const blocked=new Set('script style iframe frame object embed svg math link meta base form input textarea button select option audio video source canvas img'.split(' '))
const styleKeys=new Set(['color','background-color','font-size','font-weight','font-style','font-family','text-align','text-decoration','line-height','border','border-color','border-style','border-width','padding','margin','white-space'])
function safeStyle(element:HTMLElement){
 const out:Record<string,string>={}
 for(const key of styleKeys){const value=element.style.getPropertyValue(key).trim();if(value&&value.length<160&&/^[a-z0-9 #.,%()'"-]+$/i.test(value)&&!/url\s*\(|var\s*\(|expression\s*\(/i.test(value))out[key]=value}
 return out
}
export default defineComponent({
 props:{html:{type:String,required:true}},
 setup(props){
  return ()=>{
   const parser=document.createElement('template')
   // Parsing occurs in an inert template; no user-supplied markup is assigned
   // to the live DOM. Render only newly constructed, allowlisted VNodes.
   parser.innerHTML=props.html.slice(0,512*1024)
   let count=0
   const walk=(node:Node,depth:number):VNodeChild=>{
    if(++count>12000||depth>48)return null
    if(node.nodeType===Node.TEXT_NODE)return node.textContent||''
    if(!(node instanceof HTMLElement))return null
    const tag=node.localName
    if(blocked.has(tag))return null
    const children=Array.from(node.childNodes).map(child=>walk(child,depth+1))
    if(!allowed.has(tag))return h('span',{},children)
    const attrs:Record<string,unknown>={style:safeStyle(node)}
    if(tag==='td'||tag==='th')for(const key of ['colspan','rowspan']){const n=Number(node.getAttribute(key));if(Number.isInteger(n)&&n>=1&&n<=50)attrs[key]=n}
    // Links are text, never a navigation target.
    return h(tag==='a'?'span':tag,attrs,children)
   }
   return h('div',{class:'safe-html-preview'},Array.from(parser.content.childNodes).map(n=>walk(n,0)))
  }
 }
})
</script>
<style scoped>.safe-html-preview{flex:1;overflow:auto;padding:16px;background:var(--panel);color:var(--text);overflow-wrap:anywhere;user-select:text}.safe-html-preview table{border-collapse:collapse}.safe-html-preview td,.safe-html-preview th{border:1px solid var(--border);padding:5px}.safe-html-preview pre{white-space:pre-wrap}</style>
