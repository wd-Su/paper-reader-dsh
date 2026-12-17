// The reader runs in a sandboxed iframe. Keep durable choices in the plugin's
// preferences, and keep transient state (fullscreen and open popovers) local.
(() => {
  'use strict';
  const get=id=>document.getElementById(id);
  const themes={light:'浅色',warm:'暖纸',dark:'深色'};
  const tools=['sticky','textbox','ink','capture','figures','bookmark','outline','search'];
  const icon=path=>'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="'+path+'"/></svg>';
  const pinIcon=icon('m9 3 12 12-4 1-3 5-5-5-6 6 6-6-5-5 5-3z');
  const penIcon=icon('M15 5l4 4M4 20l5-1L21 7l-4-4L5 15z');
  const themeIcons={
    light:icon('M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5M17 12a5 5 0 1 1-10 0 5 5 0 1 1 10 0'),
    warm:icon('M4 4h6l2 2 2-2h6v15h-6l-2 2-2-2H4zM12 6v14'),
    dark:icon('M20.5 15A9 9 0 0 1 9 3.5a9 9 0 1 0 11.5 11.5Z')
  };
  const clamp=(v,min,max)=>Math.min(max,Math.max(min,v));
  window.createReaderWorkspace=({layout,update,persist})=>{
    const header=document.querySelector('.paper-head'), grip=get('sidebar-grip');
    const sidebar=get('reader-notebook'), settings=get('paper-options'), menu=get('reader-options');
    const compact=matchMedia('(max-width: 720px)');
    const prefs={theme:'light',focusTheme:'warm',focus:false,sidebar:true,width:null,
      pins:['outline','search','bookmark','capture']};
    let reading=false, open=null, activeTools=null;
    function save(){persist({workspace:{...prefs}})}
    function restore({workspace}) {
      if(!workspace || typeof workspace!=='object')return;
      for(const key of ['theme','focusTheme'])if(Object.hasOwn(themes,workspace[key]))prefs[key]=workspace[key];
      for(const key of ['focus','sidebar'])if(typeof workspace[key]==='boolean')prefs[key]=workspace[key];
      if(Number.isFinite(workspace.width))prefs.width=clamp(workspace.width,260,600);
      if(Number.isFinite(workspace.lessonWidth))prefs.lessonWidth=clamp(workspace.lessonWidth,300,2400);
      if(Array.isArray(workspace.pins))prefs.pins=[...new Set(workspace.pins.filter(t=>tools.includes(t)))];
      if(!reading)applyDefaults();
    }
    function applyDefaults(){
      layout.toolbar=!prefs.focus;
      layout.sidebar=!prefs.focus && prefs.sidebar && !compact.matches;
      update();
    }
    function placeBackButton(){
      const target=!reading?get('library-controls'):innerWidth<=520?settings:header.querySelector('.reading-controls');
      if(get('back-dsh').parentElement!==target)target.append(get('back-dsh'));
    }
    function showReader(value){
      reading=value;close();placeBackButton();
      if(layout.mode==='normal')applyDefaults();
      else update();
    }
    function close(restoreFocus=false){
      if(!open)return;
      const {button,panel}=open;open=null;
      panel.hidden=true;button.setAttribute('aria-expanded','false');
      if(restoreFocus)button.focus({preventScroll:true});
    }
    function pop(button,panel){
      const wasOpen=open?.button===button;close();
      if(wasOpen)return;
      open={button,panel};panel.hidden=false;button.setAttribute('aria-expanded','true');
      const pos=button.getBoundingClientRect();
      panel.style.right=clamp(innerWidth-pos.right,6,innerWidth-panel.offsetWidth-6)+'px';
      panel.style.top=header.offsetHeight-2+'px';
      panel.querySelector('button:not(:disabled)')?.focus({preventScroll:true});
    }
    menu.addEventListener('click',()=>pop(menu,settings));
    settings.addEventListener('click',e=>{if(e.target.closest('button'))close()});
    document.addEventListener('pointerdown',e=>{
      if(open&&!open.button.contains(e.target)&&!open.panel.contains(e.target))close();
    });
    document.addEventListener('focusin',e=>{
      if(open&&!open.panel.contains(e.target)&&!open.button.contains(e.target))close();
    });
    document.addEventListener('keydown',e=>{
      if(e.key!=='Escape'||e.defaultPrevented||document.querySelector('dialog[open]'))return;
      if(open){e.preventDefault();close(true);return}
      if(!reading)return;
      if(activeTools?.closePanels()){e.preventDefault();return}
      if(layout.mode!=='normal'||e.target.closest('textarea,input,select,[contenteditable],.pr-ink-controls,.pr-textbox-controls'))return;
      if(document.querySelector('.pr-context-menu:not([hidden]),.pr-actions:not([hidden]),.pr-capture-bar:not([hidden]),.pr-placement-target'))return;
      if(layout.sidebar&&compact.matches){e.preventDefault();toggleSidebar()}
      else if(!layout.toolbar){e.preventDefault();toggleFocus()}
    });
    function toggleFocus(){
      close();
      if(layout.mode!=='normal'){
        layout.toolbar=!layout.toolbar;
        if(!layout.toolbar)layout.sidebar=false;
      }else{
        prefs.focus=!prefs.focus;
        layout.toolbar=!prefs.focus;
        layout.sidebar=!prefs.focus&&prefs.sidebar&&!compact.matches;
        save();
      }
      update();
    }
    function toggleSidebar(){
      layout.sidebar=!layout.sidebar;
      if(!compact.matches&&layout.mode==='normal'&&layout.toolbar){prefs.sidebar=layout.sidebar;save()}
      update();
    }
    function currentTheme(){return reading&&!layout.toolbar?'focusTheme':'theme'}
    function switchTheme(theme){
      prefs[currentTheme()]=theme;paintTheme();save();
    }
    for(const [key,name] of Object.entries(themes)){
      const button=document.createElement('button');
      button.innerHTML=themeIcons[key]+name;button.dataset.name=key;
      button.addEventListener('click',()=>switchTheme(key));get('reader-themes').append(button);
    }
    const cycle=get('library-theme');
    cycle.addEventListener('click',()=>{
      const list=Object.keys(themes);switchTheme(list[(list.indexOf(prefs.theme)+1)%list.length]);
    });
    function paintTheme(){
      const theme=prefs[currentTheme()];
      document.documentElement.dataset.theme=theme;
      cycle.innerHTML=themeIcons[theme]+'<span>'+themes[theme]+'</span>';
      for(const choice of get('reader-themes').children)choice.setAttribute('aria-pressed',String(choice.dataset.name===theme));
    }
    const lessonOpen=()=>!get('lessons-pane').hidden && get('lessons-pane').classList.contains('lesson-viewing');
    const widthKey=()=>lessonOpen()?'lessonWidth':'width';
    function sideWidth(width){
      const lesson=lessonOpen();
      const max=lesson?Math.min(2400,innerWidth-320):Math.min(600,Math.floor(innerWidth*.5));
      const value=clamp(Math.round(width??(lesson?innerWidth*.5:Math.min(370,innerWidth*.29))),260,Math.max(260,max));
      get('workspace').style.setProperty('--sidebar-width',value+'px');
      for(const [name,n] of Object.entries({min:260,max:Math.max(260,max),now:value}))grip.setAttribute('aria-value'+name,String(n));
      return value;
    }
    let drag=null;
    grip.addEventListener('pointerdown',e=>{
      if(e.button!==0)return;
      drag={x:e.clientX,width:sidebar.offsetWidth,original:prefs[widthKey()]};
      grip.setPointerCapture(e.pointerId);document.body.classList.add('sizing-notes');
    });
    grip.addEventListener('pointermove',e=>{
      if(drag)sideWidth(drag.width+drag.x-e.clientX);
    });
    grip.addEventListener('pointercancel',()=>{if(drag)sideWidth(drag.original);drag=null});
    grip.addEventListener('lostpointercapture',()=>{
      document.body.classList.remove('sizing-notes');
      if(drag){prefs[widthKey()]=sidebar.offsetWidth;drag=null;save()}
    });
    grip.addEventListener('dblclick',()=>{prefs[widthKey()]=null;sideWidth(null);save()});
    grip.addEventListener('keydown',e=>{
      if(!['ArrowLeft','ArrowRight','Home','End'].includes(e.key))return;
      e.preventDefault();
      const target={Home:260,End:2400,ArrowLeft:sidebar.offsetWidth+16,ArrowRight:sidebar.offsetWidth-16};
      prefs[widthKey()]=sideWidth(target[e.key]);save();
    });
    compact.addEventListener('change',()=>{
      layout.sidebar=!compact.matches&&layout.mode==='normal'&&layout.toolbar&&prefs.sidebar;update();
    });
    const resize=()=>{sideWidth(prefs[widthKey()]);activeTools?.arrange()};
    window.addEventListener('paper-reader:lesson-layout',resize);
    window.addEventListener('resize',()=>{close();placeBackButton();resize()});
    function paint(){
      paintTheme();sideWidth(prefs[widthKey()]);
      const focus=!layout.toolbar, toggle=get('toggle-tools');
      toggle.setAttribute('aria-pressed',String(focus));
      toggle.title=focus?'退出专注阅读':'专注阅读';
      toggle.setAttribute('aria-label',toggle.title);
      toggle.querySelector('span').textContent=focus?'退出专注':'专注';
      if(focus)close();
      activeTools?.closePanels();
      grip.hidden=!layout.sidebar;
      activeTools?.arrange();
    }
    // Reparent the original viewer buttons. Commands keep their keyboard,
    // disabled and pressed state even as the toolbar runs out of space.
    function mountToolbar(bar,ui,signal){
      const slot=get('toolbar-slot'), nav=bar.querySelector('.pr-navigation'), zoom=ui.fit.parentElement;
      const pins=document.createElement('div'), chooser=document.createElement('button'), panel=document.createElement('div');
      pins.className='pr-tgroup pinned-tools';chooser.id='reader-more-tools';chooser.type='button';
      chooser.title='批注与阅读工具';chooser.setAttribute('aria-label',chooser.title);chooser.setAttribute('aria-expanded','false');
      chooser.innerHTML=penIcon+'<span>工具</span>'+icon('m7 10 5 5 5-5');
      panel.id='available-tools';panel.hidden=true;panel.className='reader-popover';
      chooser.setAttribute('aria-controls',panel.id);
      const rows=tools.map(key=>{
        const target=ui[key], row=document.createElement('div'), pin=document.createElement('button');
        row.className='tool-option';pin.innerHTML=pinIcon;pin.type='button';pin.className='pin-choice';
        const proxy=target.cloneNode(true);proxy.removeAttribute('data-r');proxy.type='button';
        proxy.addEventListener('click',()=>target.click());
        pin.addEventListener('click',()=>{
          prefs.pins=prefs.pins.includes(key)?prefs.pins.filter(k=>k!==key):[key,...prefs.pins];
          arrange();save();pin.focus({preventScroll:true});
        });
        panel.append(row);row.append(target,pin);
        return {key,row,pin,target,proxy};
      });
      bar.replaceChildren(nav,zoom,pins,chooser,panel);
      slot.replaceChildren(bar);
      const closePanels=()=>{
        if(ui.outlineBox.hidden&&ui.searchBox.hidden)return false;
        ui.outlineBox.hidden=true;ui.searchBox.hidden=true;
        ui.outline.setAttribute('aria-expanded','false');ui.search.setAttribute('aria-expanded','false');
        return true;
      };
      document.addEventListener('keydown',e=>{
        if((e.ctrlKey||e.metaKey)&&!e.altKey&&e.key.toLowerCase()==='f'&&!document.querySelector('dialog[open]')){
          e.preventDefault();close();
          if(ui.searchBox.hidden)ui.search.click();
          else ui.query.select();
        }
      },{signal});
      document.addEventListener('pointerdown',e=>{
        if(!ui.outlineBox.hidden&&!ui.outlineBox.contains(e.target)&&!ui.outline.contains(e.target))closePanels();
      },{signal});
      function arrange(){
        if(!reading || !layout.toolbar)return;
        const small=innerWidth<690;
        if(small&&zoom.parentElement!==panel)panel.prepend(zoom);
        else if(!small&&zoom.parentElement!==bar)pins.before(zoom);
        const budget=innerWidth-header.querySelector('.reading-controls').offsetWidth-get('to-library').offsetWidth
          -nav.offsetWidth-(small?0:zoom.offsetWidth)-chooser.offsetWidth-(innerWidth>520?132:38);
        const visible=innerWidth<=390?[]:prefs.pins.filter(k=>!ui[k].hidden).slice(0,Math.max(0,Math.floor(budget/34)));
        for(const {key,row,pin,target,proxy} of rows){
          const pinned=prefs.pins.includes(key),shown=visible.includes(key);
          row.hidden=target.hidden;
          pin.title=(pinned?'取消固定':'固定')+target.getAttribute('aria-label');
          pin.setAttribute('aria-label',pin.title);pin.setAttribute('aria-pressed',String(pinned));
          proxy.disabled=target.disabled;
          proxy.setAttribute('aria-pressed',target.getAttribute('aria-pressed')||'false');
          const item=shown?proxy:target;
          if(row.firstElementChild!==item)row.replaceChildren(item,pin);
        }
        for(const [index,key] of visible.entries())if(pins.children[index]!==ui[key])pins.insertBefore(ui[key],pins.children[index]||null);
        pins.hidden=!visible.length;
      }
      chooser.addEventListener('click',()=>{arrange();pop(chooser,panel)});
      panel.addEventListener('click',e=>{
        if(e.target.closest('.tool-option button:not(.pin-choice)'))close();
      });
      const changes=new MutationObserver(arrange);
      for(const node of [ui.figures,ui.capture,ui.linkBack,ui.total])changes.observe(node,{attributes:true,attributeFilter:['hidden'],childList:true});
      activeTools={arrange,closePanels};arrange();
      signal.addEventListener('abort',()=>{changes.disconnect();close();activeTools=null;bar.remove()},{once:true});
    }
    return {restore,paint,toggleFocus,toggleSidebar,showReader,mountToolbar};
  };
})();
