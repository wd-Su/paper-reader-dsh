(() => {
  'use strict';
  function size(bytes) {
    const units=['B','KiB','MiB','GiB','TiB'];
    let i=0;
    while(bytes>=1024 && i<units.length-1){bytes/=1024;i++;}
    return bytes.toLocaleString('zh-CN',{maximumFractionDigits:1})+' '+units[i];
  }

  async function open({$,el,rpc,modal,toast,flushProgress,state}) {
    const dialog=$('sheet-modal'),loading=el('p','meta','正在读取本机书库…');
    modal('存储与备份',loading);
    let info;
    try {
      await flushProgress(true);
      info=await rpc('storageInfo');
    } catch(error) {
      loading.textContent=error.message;
      return;
    }
    if(!dialog.open || !loading.isConnected)return;

    const view=$('storage-template').content.firstElementChild.cloneNode(true);
    const get=id=>view.querySelector('#storage-'+id);
    const hours=get('hours'),keep=get('keep'),autoExport=get('auto-export'),target=get('target');
    const live=()=>view.isConnected && dialog.open;
    const settings=()=>({backupHours:Number(hours.value),keep:keep.valueAsNumber,autoExport:autoExport.checked});
    function feedback(message,error=false) {
      if(!live()){if(message)toast(message);return;}
      get('message').textContent=message;
      get('message').dataset.error=String(error);
    }
    function updateButtons() {
      const dirty=Object.entries(settings()).some(([key,value])=>value!==info.settings[key]);
      get('save').disabled=!dirty || !keep.validity.valid;
      get('backup').disabled=get('change').disabled=get('export').disabled=dirty;
      if(!keep.validity.valid)feedback('请填写 1 到 30 之间的整数。',true);
      else feedback(dirty?'请先保存设置，关闭窗口会放弃改动。':'');
    }
    function step(page) {
      const overview=page==='overview',confirm=page==='confirm';
      get('overview').hidden=get('save').hidden=!overview;
      get('migrate').hidden=get('back').hidden=overview;
      get('next').hidden=page!=='target';
      get('confirmation').hidden=get('confirm').hidden=!confirm;
      get('target-help').hidden=target.hidden=confirm;
      get('destination').hidden=!confirm;
      get('destination').textContent=target.value;
      $('dialog-title').textContent=overview?'存储与备份':confirm?'确认迁移书库':'更改书库位置';
      dialog.scrollTop=0;
      feedback('');
      if(page==='target')target.focus();
      if(confirm)get('back').focus();
    }
    function refresh(value) {
      info=value;
      for(const key of ['directory','assets','documents','turns'])get(key).textContent=info[key];
      get('bytes').textContent=size(info.bytes);
      get('export-dir').textContent=info.exportDir;
      get('backup-dir').textContent=info.backupDir;
      get('source').textContent=info.directory;
      get('change').hidden=info.locked;
      get('locked').hidden=!info.locked;
      get('config').hidden=info.locked || info.directory===info.defaultDirectory;
      get('config').textContent='请保留位置配置文件　'+info.configFile;
      get('backup-status').textContent=info.backupCount
        ? info.backupCount+' 份 · '+size(info.backupBytes)+' · 最近 '+new Date(info.lastBackup).toLocaleString('zh-CN')
        : '尚无备份';
      get('warning').textContent=info.lastError || '';
      get('warning').hidden=!info.lastError;
      hours.value=info.settings.backupHours;
      keep.value=info.settings.keep;
      autoExport.checked=info.settings.autoExport;
      updateButtons();
    }
    // Keep late RPC responses from changing a newer dialog. Migration is the
    // only operation that must finish before the reader accepts more edits.
    async function run(method,params,pending,success) {
      if(view.hasAttribute('aria-busy'))return;
      const moving=method==='storageMigrate',prevent=e=>e.preventDefault();
      if(moving) {
        dialog.addEventListener('cancel',prevent);
        $('close-dialog').disabled=true;
      }
      view.setAttribute('aria-busy','true');
      const enabled=view.querySelectorAll('button:enabled,input:enabled,select:enabled');
      for(const control of enabled)control.disabled=true;
      feedback(pending);
      let result;
      try {result=await rpc(method,params);}
      catch(error) {feedback(error.message,true);return;}
      finally {
        for(const control of enabled)control.disabled=false;
        view.removeAttribute('aria-busy');
        if(moving) {
          dialog.removeEventListener('cancel',prevent);
          $('close-dialog').disabled=false;
        }
      }
      if(live() && method!=='storageOpen') {
        refresh(result);
        if(moving)step('overview');
      }
      feedback(success(result));
    }

    modal('存储与备份',view);
    refresh(info);
    for(const control of [hours,keep,autoExport])control.oninput=updateButtons;
    for(const button of view.querySelectorAll('[data-open]')) {
      button.onclick=()=>run('storageOpen',{kind:button.dataset.open},'正在打开目录…',()=>'');
    }
    get('save').onclick=()=>run('storageSettings',settings(),'正在保存设置…',()=>'设置已保存。');
    get('backup').onclick=()=>run('storageBackup',{},'正在备份书库…',()=>'整库备份已完成。');
    get('export').onclick=()=>run('storageExport',{},'正在导出笔记…',result=>'已导出 '+result.exported+' 篇文献的笔记。');
    get('change').onclick=()=>{
      if(state.importing || state.pending.size)return feedback('请在导入和问答完成后再迁移书库。',true);
      target.value='';
      target.placeholder=info.directory.startsWith('/')?'例如 /home/me/PaperReader':'例如 D:\\PaperReader';
      step('target');
    };
    get('back').onclick=()=>step(target.hidden?'target':'overview');
    get('next').onclick=()=>{
      target.value=target.value.trim();
      const absolute=info.directory.startsWith('/')?target.value.startsWith('/'):/^[a-z]:[\\/]/i.test(target.value);
      if(!absolute || target.value===info.directory) {
        feedback('请输入与当前位置不同的本机绝对路径。',true);
        target.focus();
        return;
      }
      step('confirm');
    };
    target.onkeydown=e=>{
      if(e.key==='Enter' && !e.isComposing){e.preventDefault();get('next').click();}
    };
    get('confirm').onclick=()=>run('storageMigrate',{directory:target.value,source:info.directory},
      '正在迁移并校验书库，请勿退出 DSH…',()=>'已切换到新书库。原书库已保留。');
  }
  window.paperStorage={open};
})();
