"""Runs the app's screens in headless Chromium with a stand-in for the Android bridge."""
import functools, http.server, re, pathlib, sys, threading
from playwright.sync_api import sync_playwright, expect

ROOT = pathlib.Path(sys.argv[1] if len(sys.argv) > 1 else pathlib.Path(__file__).resolve().parent.parent)
SHOTS = pathlib.Path(sys.argv[2] if len(sys.argv) > 2 else "/tmp/shots"); SHOTS.mkdir(parents=True, exist_ok=True)

class Quiet(http.server.SimpleHTTPRequestHandler):
    extensions_map = {**http.server.SimpleHTTPRequestHandler.extensions_map, ".js": "text/javascript"}
    def log_message(self, *a): pass

srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(Quiet, directory=str(ROOT)))
threading.Thread(target=srv.serve_forever, daemon=True).start()
URL = f"http://127.0.0.1:{srv.server_port}/index.html"

BRIDGE = """
let key = null; window.sent = [];
window.Android = {
  copy(t){ window.copied = t }, watch: false, allowed: false, watchState(){ return !this.watch ? 'off' : this.allowed ? 'on' : 'needs-access' }, setWatch(v){ this.watch = v }, openNotificationAccess(){ this.allowed = true }, openAppInfo(){}, openSebi(t){ window.opened = t }, ready(){}, saveKey(k){ key = k; return true }, hasKey(){ return !!key }, deleteKey(){ key = null },
  gemini(id, body){ window.sent.push(body);
    const b = JSON.parse(body);
    const text = b.input[0].text === 'Review this video.' ? JSON.stringify({transcript:'guaranteed returns, join today only', observations:['Lip movement lags the voice']})
      : JSON.stringify({claims:[{category:'advance', quote:'send a small amount first', reason:'Paying first lets them take money before you can check.'}]});
    setTimeout(() => window.nativeReply(id, 200, JSON.stringify({steps:[{type:'model_output', content:[{type:'text', text}]}]})), 50);
  }
};
"""
failed = []
def check(name, ok):
    print(("PASS " if ok else "FAIL ") + name)
    if not ok: failed.append(name)

with sync_playwright() as p:
    browser = p.chromium.launch()
    page = browser.new_page(viewport={"width": 390, "height": 844})
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("console", lambda m: m.type == "error" and errors.append(m.text))
    page.add_init_script(BRIDGE)
    page.goto(URL); page.wait_for_load_state("networkidle")
    res = page.locator("#result")
    def go(v): page.click(f"nav [data-go={v}]" if v in ("home","history","report","settings") else f".tile[data-go={v}]")
    def tool(v): go("home"); go(v)
    page.screenshot(path=str(SHOTS / "0-home.png"))
    go("fraud")

    page.click("#scan"); check("empty input asks for text", "Enter some text" in res.inner_text())
    page.fill("#msg", "Guaranteed returns! Pay ₹1 to verify. Join today only.")
    page.fill("#upi", "upi://pay?pa=quickprofit@ybl&am=1")
    page.click("#scan"); page.wait_for_selector(".verdict.high")
    check("fraud: high risk shown", "High risk" in res.inner_text())
    check("fraud: says not a @valid ID", "not a @valid ID" in res.inner_text())
    check("first-time receiver flagged", "New receiver" in res.inner_text())
    page.screenshot(path=str(SHOTS / "1-fraud.png"), full_page=True)
    res.get_by_role("button", name="This alert looks wrong").click()
    go("history"); check("history keeps the result and the dispute", "High risk" in page.inner_text("#histList") and "marked this alert" in page.inner_text("#histList"))
    check("message text not stored", page.evaluate("!localStorage.getItem('history').includes('Join today only!')"))
    go("report"); check("complaint summary filled", "quickprofit@ybl" in page.input_value("#complaint"))
    page.click("#copyComplaint"); check("summary copied", "Investment fraud complaint" in page.evaluate("window.copied"))
    page.screenshot(path=str(SHOTS / "6-report.png"), full_page=True)
    page.go_back(); page.wait_for_timeout(200); check("back returns to previous screen", page.is_visible("#history"))
    go("home"); page.click("#verifyBtn")
    check("button opens SEBI page with the UPI ID", page.evaluate("window.opened") == "quickprofit@ybl" and page.evaluate("window.copied") == "quickprofit@ybl")
    go("fraud")

    page.fill("#msg", "<img src=x onerror=window.hacked=1> hello"); page.fill("#upi", "")
    page.click("#scan")
    check("pasted HTML is not executed", page.evaluate("!window.hacked") and page.locator("#result img").count() == 0)

    go("settings"); page.fill("#key", "TEST-KEY-123"); page.click("#save"); page.wait_for_timeout(500)
    check("key saved through bridge, field cleared", page.input_value("#key") == "" and "AES-256" in page.inner_text("#keyState"))
    page.screenshot(path=str(SHOTS / "4-settings.png"))
    check("key not in web storage", page.evaluate("!JSON.stringify(localStorage).includes('TEST-KEY')"))

    tool("media")
    page.set_input_files("#file", files=[{"name": "a.mp4", "mimeType": "video/mp4", "buffer": b"\0" * 2000}])
    page.click("#transcribe"); check("video needs consent first", "consent" in page.inner_text("#tStatus"))
    page.check("#okVideo"); page.click("#transcribe")
    expect(page.locator("#script")).not_to_have_value("")
    page.fill("#speaker", "NSE"); page.click("#checkClip"); page.wait_for_selector(".verdict")
    check("video: transcript scored, official link given", "Check this" in res.inner_text() and "nseindia" in res.inner_html())
    check("video: AI observations shown", "Lip movement lags" in res.inner_text())
    check("high reasoning requested", page.evaluate("JSON.parse(window.sent[0]).generation_config.thinking_level") == "high")
    page.screenshot(path=str(SHOTS / "2-video.png"), full_page=True)

    check("picker accepts videos only", page.get_attribute("#file", "accept") == "video/*")
    page.set_input_files("#file", files=[{"name": "i.png", "mimeType": "image/png", "buffer": (ROOT / "icons" / "icon-192.png").read_bytes()}])
    page.click("#c2pa"); check("a picture is refused", "Choose a video" in page.inner_text("#c2paOut"))
    want = {"signed.mp4": "has not confirmed who signed", "signed_ai.mp4": "made with AI", "tampered.mp4": "does not match", "unsigned.mp4": "No C2PA signature"}
    for f in sys.argv[3:]:
        name = pathlib.Path(f).name
        page.set_input_files("#file", f); page.click("#c2pa")
        expect(page.locator("#c2paOut")).not_to_have_text(re.compile("^(Checking…)?$"), timeout=60000)
        out = page.inner_text("#c2paOut"); check(f"C2PA {name}: {out[:80]}", want[name] in out)
    page.set_input_files("#file", sys.argv[3]); page.click("#c2pa"); expect(page.locator("#c2paOut")).to_contain_text("signature", timeout=60000)
    page.screenshot(path=str(SHOTS / "5-c2pa.png"), full_page=True)
    check("interface has no Telugu or Hindi text", page.evaluate("!/[\\u0900-\\u097F\\u0C00-\\u0C7F]/.test(document.documentElement.outerHTML.replace(document.querySelector('#result').innerHTML,''))"))

    tool("helper")
    check("no model choice", page.locator("#model").count() == 0)
    page.fill("#tip", "Trust me and send a small amount first. Call 9876543210.")
    page.check("#okAi"); page.click("#explain"); page.wait_for_selector(".verdict")
    check("helper: AI claim shown with our explanation", "found by AI" in res.inner_text() and "AI reasoning" in res.inner_text())
    check("helper: phone number removed before sending", page.evaluate("!window.sent.at(-1).includes('9876543210')"))
    check("three results shown together", "All three checks" in res.inner_text() and "Not checked" not in res.inner_text())
    check("claims and unverified list shown", "What it claims or asks" in res.inner_text() and "could not be verified" in res.inner_text())
    page.screenshot(path=str(SHOTS / "3-helper.png"), full_page=True)

    page.evaluate("window.receiveShare('guaranteed returns shared from chat', false)")
    check("shared text lands in message box", "shared from chat" in page.input_value("#msg"))
    go("settings")
    page.route("https://raw.githubusercontent.com/**", lambda r: r.fulfill(status=200, headers={"access-control-allow-origin": "*"}, body=(ROOT / "data" / r.request.url.rsplit("/",1)[1]).read_text(), content_type="application/json"))
    page.fill("#dataUrl", "https://github.com/me/repo"); page.click("#save")
    expect(page.locator("#dataState")).to_contain_text("from your GitHub", ignore_case=True)
    check("GitHub repo link loads the lists", True)
    page.click("#watchToggle"); check("warnings ask for access", "One more step" in page.inner_text("#watchState"))
    page.click("#watchAccess"); page.evaluate("document.dispatchEvent(new Event('visibilitychange'))")
    check("warnings shown as on", "Warnings are on" in page.inner_text("#watchState"))
    page.screenshot(path=str(SHOTS / "7-watch.png"), full_page=True)
    page.click("#watchToggle"); check("warnings can be turned off", "Warnings are off" in page.inner_text("#watchState"))
    page.click("#forget"); check("key can be removed", "No key saved" in page.inner_text("#keyState"))
    check("no page errors " + str(errors[:3]), not errors)
    browser.close()
srv.shutdown()
print("FAILED:", failed if failed else "none")
sys.exit(1 if failed else 0)
