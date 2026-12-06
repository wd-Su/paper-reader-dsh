"""Exercise the bounded sidebar and exact tag search in an isolated DSH desktop library."""
import runpy
import sqlite3
import tempfile
from contextlib import closing
from pathlib import Path

from playwright.sync_api import expect


def exercise(page):
    page.get_by_role("button", name="论文阅读", exact=True).click()
    panel=page.frame_locator('iframe[title="论文阅读"]')
    panel.locator("#import-file").set_input_files({"name":"分页测试.txt","mimeType":"text/plain","buffer":b"Notes fixture"})
    expect(panel.locator(".pr-prose")).to_contain_text("Notes fixture")
    frame=next(f for f in page.frames if f.parent_frame)
    frame.evaluate("""async()=>{
      const api=window.paperReader, [doc]=await api.call('list');
      const backup=await api.call('backup',{id:doc.id});
      backup.document.assets=Array.from({length:1200},(_,i)=>({
        id:'test-'+i,type:'note',page:1,group:'idea',text:'笔记 '+i,
        tags:[i%20===0?'选读':'普通'],createdAt:new Date(1700000000000+i).toISOString()
      }));
      Object.assign(backup.document.assets[0],{text:'只在打开时显示的长感悟',noteKind:'sticky',placement:{x:.4,y:.3}});
      await api.call('restore',{backup});
    }""")
    panel.locator("#to-library").click()
    panel.locator(".paper-row").first.click()
    cards=panel.locator(".asset-card")
    expect(panel.locator("#note-count")).to_have_text("1200")
    expect(cards).to_have_count(40)
    panel.locator("#asset-tag-filter").select_option("选读")
    expect(cards).to_have_count(40)
    nav=panel.locator("#asset-list")
    nav.get_by_role("button",name="下一页").click()
    expect(cards).to_have_count(20)
    expect(cards.first).to_contain_text("笔记 800")
    panel.locator("#to-library").click()
    panel.locator("#shelf-assets").click()
    panel.locator("#library-query").fill("#选读")
    expect(panel.locator(".asset-result")).to_have_count(40)
    expect(panel.locator(".asset-result").first).to_contain_text("#选读")
    panel.locator("#shelf-list").get_by_role("button",name="下一页").click()
    expect(panel.locator(".asset-result")).to_have_count(20)
    panel.locator("#library-query").fill("长感悟")
    result=panel.locator(".asset-result")
    expect(result).to_have_count(1)
    expect(result).to_contain_text("打开便利贴")
    expect(result).not_to_contain_text("长感悟")
    result.click()
    expect(panel.locator("#edit-note")).to_have_value("只在打开时显示的长感悟")
    print("Verified 1,200 notes in desktop DSH, 60 exact tag hits, and 40-card pages in both results lists.")


if __name__=="__main__":
    run=runpy.run_path(str(Path(__file__).with_name("native-startup.py")))["run"]
    with tempfile.TemporaryDirectory(prefix="reader-note-paging-") as tmp:
        directory=Path(tmp)
        run(directory,exercise)
        with closing(sqlite3.connect((directory/"library"/"library.sqlite3").as_uri()+"?mode=ro",uri=True)) as db:
            fts=db.execute("SELECT fts FROM reader_search_meta").fetchone()[0]
            print("Packaged desktop substring search:", "FTS5 trigram" if fts else "literal search")
