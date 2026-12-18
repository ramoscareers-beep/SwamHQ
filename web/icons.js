const art={
 folder:'M2 7V5h7l3 3h10v12H2zm0 4h20',
 office:'M3 21h18M5 21V4h9v17m0-12h5v12M8 8h3m-3 4h3m-3 4h3',
 tree:'M9 3h6v5H9zM3 16h6v5H3zm12 0h6v5h-6zM12 8v4m-6 4v-4h12v4',
 campus:'M2 4h8v7H2zm12 0h8v7h-8zM2 15h8v5H2zm12 0h8v5h-8z',
 chart:'M4 20V9m5 11V4m6 16v-7m5 7V7',
 pulse:'M2 12h5l3-8 4 16 3-8h5', down:'M6 9l6 6 6-6', close:'M6 6l12 12M6 18L18 6',
 mute:'M4 9h4l5-4v14l-5-4H4zm13 1 5 5m-5 0 5-5',
 audio:'M3 9h4l5-4v14l-5-4H3zm13-1q4 4 0 8m3-11q7 7 0 14',
 expand:'M3 9V4h6m6 0h6v5m0 6v5h-6m-6 0H3v-5',
 settings:'M10 2h4l1 3 3 1 3-1 2 4-3 2v3l2 2-2 4-3-1-2 1-1 2h-4l-1-3-3-1-2 1-2-4 2-2v-3L2 8l2-4 3 1 2-1zM15.5 12a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0',
 users:'M14 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0M2 20q0-5 8-5t8 5M17 5q5 3 0 6m2 4q3 1 3 5',
 warning:'M12 3 2 21h20zM12 10v4m0 3v.1', link:'M9 15l6-6M7 12l-2 2a4 4 0 0 0 6 6l3-3m3-5 2-2a4 4 0 0 0-6-6l-3 3',
 camera:'M3 6h12v12H3zm12 4 6-3v10l-6-3', plus:'M5 12h14M12 5v14', minus:'M5 12h14',
 back:'M3 10A9 9 0 1 1 5 18M3 5v5h5m4-2v5l3 2', pause:'M8 5h2v14H8zm6 0h2v14h-2z',
 play:'M6 4l13 8-13 8z', flag:'M5 21V4h8l2 2h6v9h-7l-2-2H5'
}
export function icon(key){
 const el=document.createElementNS('http://www.w3.org/2000/svg','svg')
 el.setAttribute('viewBox','0 0 24 24')
 el.setAttribute('aria-hidden','true')
 const shape=document.createElementNS(el.namespaceURI,'path')
 shape.setAttribute('d',art[key])
 el.append(shape)
 return el
}
export function setup(){
 for(const node of document.querySelectorAll('[data-icon]')){
   node.prepend(icon(node.dataset.icon))
   if(node.title&&!node.textContent.trim())node.setAttribute('aria-label',node.title)
 }
}
