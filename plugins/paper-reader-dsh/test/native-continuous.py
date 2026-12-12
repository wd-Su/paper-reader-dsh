"""Virtual pages, annotations and exact restoration in an isolated DSH profile."""
from pathlib import Path
import runpy
import tempfile
import pymupdf
from playwright.sync_api import expect


def fixture():
    with pymupdf.open() as pdf:
        for i in range(42):
            p=pdf.new_page(width=600,height=(900,1030,760)[i%3])
            for n in range(9):
                p.insert_text((32,64+75*n),f'Sentence {n+1} of page {i+1}. Deep reading.',fontsize=14)
        return pdf.tobytes()


def exercise(page):
    page.set_default_timeout(25000)
    page.set_viewport_size({"width":1280,"height":800})
    errors=[]
    page.on("pageerror",lambda error:errors.append(str(error)))
    page.get_by_role("button",name="论文阅读",exact=True).click()
    frame=page.frame_locator('iframe[title="论文阅读"]')
    stage=frame.locator(".pr-stage")
    current=frame.locator('.pr-sheet[data-r="sheet"]')
    def upload(name,mime,body):
        frame.locator("#import-file").set_input_files({"name":name,"mimeType":mime,"buffer":body})
    def mode(value):
        frame.locator("#reader-options").click()
        button=frame.locator("#mode-"+value)
        button.click()
        expect(button).to_have_attribute("aria-pressed","true")
    def jump(n):
        field=frame.locator('[data-r="page"]')
        field.fill(str(n))
        field.press("Enter")
        expect(current).to_have_attribute("data-page",str(n))
        expect(current.locator(".pr-pdf-text span").first).to_be_visible()
        page.wait_for_timeout(280)
    def coordinates():
        return current.evaluate("""el=>{
          const s=el.closest('.pr-stage'),v=s.getBoundingClientRect(),b=el.getBoundingClientRect(),css=getComputedStyle(s);
          return [v.left+parseFloat(css.paddingLeft)-b.left,v.top+parseFloat(css.paddingTop)-b.top];
        }""")
    def reopen(name):
        frame.locator("#to-library").click()
        frame.locator(".paper-row").filter(has_text=name).click()
        expect(current).to_be_visible()
        page.wait_for_timeout(400)
    upload("Many pages.pdf","application/pdf",fixture())
    expect(current.locator(".pr-pdf-text")).to_contain_text("page 1.")
    expect(frame.locator(".pr-sheet")).to_have_count(1)
    mode("scroll")
    second=frame.locator('.pr-sheet[data-page="2"]')
    expect(second.locator(".pr-pdf-text")).to_contain_text("page 2.")
    second.evaluate("el=>el.closest('.pr-stage').scrollBy(0,el.getBoundingClientRect().top-420)")
    expect(current).to_have_attribute("data-page","1")
    second.locator(".pr-pdf-text span").first.dblclick(position={"x":23,"y":5})
    expect(current).to_have_attribute("data-page","2")
    frame.locator('[data-r="markChoice"]').click()
    frame.locator("#edit-note").fill("Selected on page two")
    frame.locator("#sheet-modal").get_by_role("button",name="保存",exact=True).click()
    expect(second.locator(".pr-ink")).to_have_count(1)
    expect(frame.locator('[data-page="1"] .pr-ink')).to_have_count(0)
    assert frame.locator(".pr-sheet").count()<=5
    stage.evaluate("s=>s.scrollBy(0,650)")
    expect(current).to_have_attribute("data-page","2")
    stage.evaluate("s=>s.scrollBy(0,1300)")
    expect(current).to_have_attribute("data-page","3")
    jump(34)
    assert frame.locator(".pr-sheet").count()<=5
    # Evicting a previous sheet of another height adjusts the scroll offset.
    # Its scroll event should not clear the selection just made on page 35.
    following=frame.locator('.pr-sheet[data-page="35"]')
    following.evaluate("el=>el.closest('.pr-stage').scrollBy(0,el.getBoundingClientRect().top-420)")
    following.locator(".pr-pdf-text span").first.dblclick(position={"x":23,"y":5})
    page.wait_for_timeout(200)
    expect(current).to_have_attribute("data-page","35")
    expect(frame.locator('[data-r="actions"]')).to_be_visible()
    frame.locator('[data-r="clearQuote"]').click()
    jump(34)
    frame.locator('[data-r="more"]').click()
    page.wait_for_timeout(350)
    stage.evaluate("s=>s.scrollTo(85,s.scrollTop+173)")
    page.wait_for_timeout(350)
    before=coordinates()
    assert before[0]>20 and before[1]>100, before
    reopen("Many pages")
    expect(current).to_have_attribute("data-page","34")
    expect(frame.locator("#mode-scroll")).to_have_attribute("aria-pressed","true")
    after=coordinates()
    assert max(abs(a-b) for a,b in zip(before,after))<4,(before,after)
    stage.evaluate("s=>s.scrollTop=s.scrollHeight")
    expect(current).to_have_attribute("data-page","42")
    stage.evaluate("s=>s.scrollTop=0")
    expect(current).to_have_attribute("data-page","1")
    expect(second.locator(".pr-ink")).to_have_count(1)
    mode("single")
    expect(frame.locator(".pr-sheet")).to_have_count(1)
    stage.evaluate("s=>s.scrollTop=325")
    page.wait_for_timeout(250)
    reopen("Many pages")
    assert abs(coordinates()[1]-325)<3, coordinates()
    frame.locator("#to-library").click()
    upload("Sections.md","text/markdown",b"# Start\f# Second\n\n"+b"Some material to retain. "*180+b"\f# Third")
    expect(frame.locator(".pr-prose")).to_contain_text("Start")
    mode("scroll")
    second.locator(".pr-prose").evaluate("el=>el.scrollIntoView({block:'start'})")
    expect(current).to_have_attribute("data-page","2")
    stage.evaluate("s=>s.scrollBy(0,245)")
    page.wait_for_timeout(300)
    before=coordinates()
    reopen("Sections")
    expect(current).to_have_attribute("data-page","2")
    assert abs(coordinates()[1]-before[1])<4,(before,coordinates())
    assert not errors,errors


if __name__=="__main__":
    run=runpy.run_path(str(Path(__file__).with_name("native-startup.py")))["run"]
    with tempfile.TemporaryDirectory(prefix="reader-continuous-") as tmp:
        run(Path(tmp),exercise)
    print("Verified virtual pages, selection on neighbors, scrolling, zoom and precise reading restoration.")
