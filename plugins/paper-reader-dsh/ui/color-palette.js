(() => {
  'use strict';
  const colors=[
    ['红色','#D14343'],['橙色','#E27B32'],['黄色','#E8BD38'],['绿色','#42915D'],
    ['青色','#25888C'],['蓝色','#4075BC'],['紫色','#8056A4'],['粉色','#D76292'],
    ['灰色','#757984'],['黑色','#282C34']
  ];
  function attach(input) {
    const row=document.createElement('span');
    row.className='basic-colors';row.setAttribute('role','group');row.setAttribute('aria-label','基础颜色');
    for(const [name,hex] of colors) {
      const button=document.createElement('button');
      button.type='button';button.title=name;button.setAttribute('aria-label',name);
      button.dataset.color=hex;button.style.setProperty('--swatch',hex);
      button.setAttribute('aria-pressed','false');
      button.onclick=()=>{
        input.value=hex;
        input.dispatchEvent(new Event('input',{bubbles:true}));
      };
      row.append(button);
    }
    (input.closest('label') || input).before(row);
    return {select(color){
      const selected=color?.toUpperCase();
      for(const button of row.children) button.setAttribute('aria-pressed',String(button.dataset.color===selected));
    }};
  }
  window.paperPalette={attach};
})();
