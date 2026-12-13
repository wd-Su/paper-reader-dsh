"""Exercise the packaged Windows reader over dsh-app:// in a temporary profile.

Set DSH_DESKTOP_EXE to the installed executable if the dsh CLI is not on PATH.
The fake API key only dismisses desktop onboarding; the test never calls a model.
"""
import os
import shutil
import subprocess
import tempfile
import time
from pathlib import Path

import psutil
from playwright.sync_api import expect, sync_playwright


REPO = Path(__file__).resolve().parents[1]


def smoke(page):
    page.set_default_timeout(22000)
    entry=page.get_by_role("button", name="论文阅读", exact=True)
    entry.wait_for()
    opened=time.perf_counter()
    entry.click()
    panel = page.frame_locator('iframe[title="论文阅读"]')
    expect(panel.locator("#shelf-count")).to_have_text("0 篇论文")
    shelf_ms=round(1000*(time.perf_counter()-opened))
    assert page.evaluate("location.protocol") == "dsh-app:"
    # This is the packaged Electron HTTP/IPC bridge, not an HTTP test server.
    native = page.evaluate("""async()=>{const request=window.__DSH_TRANSPORT__?.fetch||fetch;
      const res=await request('api/paper-reader',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({method:'ping',params:{padding:'X'.repeat(4*1024*1024+32768)}})});
      return res.ok && (await res.json()).value?.ready;}""")
    assert native
    frame = next(f for f in page.frames if f.parent_frame)
    report = frame.evaluate("""async()=>{const api=paperReader, original=api.call, calls=[];
      api.call=async(method,...args)=>{calls.push(method);return original(method,...args);};
      const t=performance.now();document.querySelector('#hero-extra').click();
      const deadline=t+15000;
      while(!document.querySelector('.pr-md-figure img')?.naturalWidth){
        if(performance.now()>deadline)throw Error('Reading example did not open');
        await new Promise(r=>setTimeout(r,8));
      }
      return {milliseconds:Math.round(performance.now()-t),calls};}""")
    assert report["calls"].count("importFile") == 1
    assert not set(report["calls"]) & {"readFile", "beginImport", "importChunk", "finishImport"}
    doc_id = frame.evaluate("async()=> (await paperReader.call('list'))[0].id")
    frame.locator("#back-dsh").click()
    expect(page.locator('iframe[title="论文阅读"]')).to_have_count(0)
    # A parent from a different plugin build may have no preference/navigation
    # methods. Only these two optional calls fail. All library RPCs remain real.
    page.add_init_script("""(()=>{if(parent===window)return;
      let api;
      Object.defineProperty(window,'paperReader',{configurable:true,get:()=>api,set:original=>{
        api={...original,ready:original.ready.then(value=>value?.docId?value:null),
          call(method,...rest){if(['launch','getPrefs'].includes(method)){
            return Promise.reject(Error('未知阅读操作。'));}
            return original.call(method,...rest);}};
      }});
    })()""")
    page.get_by_role("button", name="论文阅读", exact=True).click()
    expect(panel.locator("#shelf-count")).to_have_text("1 篇论文")
    expect(panel.locator(".paper-row")).to_contain_text("论文精读操作示例")
    expect(panel.locator("#hero-detail")).not_to_contain_text("未知阅读操作")
    frame = next(f for f in page.frames if f.parent_frame)
    assert frame.evaluate("async()=>{try{await paperReader.call('launch');return false;}catch(e){return e.message==='未知阅读操作。';}}")
    legacy = frame.evaluate("""async()=>{try{await Promise.all([paperReader.call('getPrefs'),paperReader.call('launch')]);
      return 'list';}catch(e){return '阅读服务未能打开。'+e.message;}}""")
    assert legacy == "阅读服务未能打开。未知阅读操作。"
    frame.locator("#back-dsh").click()
    # Handoff arrives with the session port even if the preferences route is absent.
    page.evaluate("(id)=>sessionStorage.setItem('paper-reader-launch-id',id)",doc_id)
    page.get_by_role("button", name="论文阅读", exact=True).click()
    expect(panel.locator("#paper-title")).to_have_text("论文精读操作示例")
    expect(panel.locator(".pr-md-figure img").first).to_be_visible()
    print("Packaged desktop verified with populated library, optional-operation failure, and native handoff.",
          {"firstPanelMs":shelf_ms,"example":report})


def run(directory, exercise=smoke, patch="[]\n", extra_env=None, extra_bundles=None):
    cli = shutil.which("dsh")
    exe = Path(os.environ["DSH_DESKTOP_EXE"]) if "DSH_DESKTOP_EXE" in os.environ else Path(cli).resolve().parents[4] / "DeepSeek Harness.exe"
    assert exe.is_file(), "Set DSH_DESKTOP_EXE to the installed Windows desktop executable"
    profile = directory/"dsh/profiles/desktop"
    profile.mkdir(parents=True)
    (profile/"node_modules").mkdir()
    import json
    bundles={"paper-reader-dsh":REPO, **(extra_bundles or {})}
    (profile/"package.json").write_text(json.dumps({"name":"dsh-profile-desktop","private":True,
        "dependencies":{name:"link:"+path.as_posix() for name,path in bundles.items()},
        "dsh":{"profile":{"bundles":["@deepseek-ai/dsh-base","@deepseek-ai/dsh-web-app", *bundles]}}}),encoding="utf-8")
    (profile/"cordis.yml").write_text("[]\n")
    (profile/"cordis.patch.yml").write_text(patch,encoding="utf-8")
    # Junctions on Windows require no administrator privilege.
    for name, path in bundles.items():
        dest=profile/"node_modules"/name
        dest.parent.mkdir(parents=True,exist_ok=True)
        subprocess.run(["cmd","/d","/c","mklink","/J",str(dest),str(path)],
                       capture_output=True,check=True)
    env=dict(os.environ, DSH_HOME=str(directory/"dsh"), PAPER_READER_HOME=str(directory/"library"),
             DEEPSEEK_API_KEY="unused-local-test-placeholder")
    env.update(extra_env or {})
    ui=directory/"electron"
    win=subprocess.STARTUPINFO()
    win.dwFlags|=subprocess.STARTF_USESHOWWINDOW
    win.wShowWindow=0
    proc=subprocess.Popen([str(exe),"--user-data-dir="+str(ui),"--remote-debugging-address=127.0.0.1",
                           "--remote-debugging-port=0","--window-position=-20000,-20000"],
                           env=env,startupinfo=win,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
    try:
        info=ui/"DevToolsActivePort"
        for _ in range(450):
            # On Windows the file can be visible before Electron releases its
            # exclusive handle. Require a readable, complete port line.
            try:
                port, separator, _ = info.read_text().partition("\n")
                if separator and port.isdigit(): break
            except (FileNotFoundError, PermissionError):
                pass
            if proc.poll() is not None: raise RuntimeError("Isolated desktop exited")
            time.sleep(.1)
        else:
            raise TimeoutError("Isolated desktop did not advertise its debugging port")
        with sync_playwright() as playwright:
            browser=playwright.chromium.connect_over_cdp("http://127.0.0.1:"+port)
            until=time.monotonic()+45
            while time.monotonic()<until:
                pages=[p for c in browser.contexts for p in c.pages if p.url.startswith("dsh-app:")]
                if pages: break
                time.sleep(.1)
            assert pages, "Packaged desktop workspace did not open"
            exercise(pages[0])
    finally:
        # Only stop the isolated instance created by this test and its children.
        if proc.poll() is None:
            for child in psutil.Process(proc.pid).children(recursive=True):
                try: child.kill()
                except psutil.NoSuchProcess: pass
            proc.kill()
        proc.wait(5)


if __name__=="__main__":
    with tempfile.TemporaryDirectory(prefix="paper-reader-native-") as tmp: run(Path(tmp))
