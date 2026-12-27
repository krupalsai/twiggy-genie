"""Browser smoke against the disposable local production server (no live AI)."""
import os
from urllib.parse import urlparse
from playwright.sync_api import sync_playwright, expect

base = os.getenv("SMOKE_URL", "http://127.0.0.1:3100")
assert urlparse(base).hostname in {"127.0.0.1", "localhost", "::1"}

with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=os.getenv("CHROMIUM_PATH") or None, args=["--no-sandbox"])
    for width, height in [(1280, 800), (390, 844)]:
        page = browser.new_page(viewport={"width": width, "height": height})
        errors = []
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.goto(base)
        page.get_by_label("Budget ₹ (optional)").fill("1500")
        page.get_by_role("button", name="Start ordering").click()
        expect(page.get_by_role("button", name="Orders", exact=True)).to_be_visible()
        page.get_by_role("button", name="Orders", exact=True).click()
        expect(page.get_by_text("No orders yet.", exact=False)).to_be_visible()
        # Add a synthetic fixture via the same authenticated REST cart route;
        # exercise preview, confirmation, order history and cancellation in UI.
        token = page.evaluate("localStorage.getItem('twiggy-token')")
        headers = {"Authorization": "Bearer " + token}
        response = page.request.post(base + "/api/cart/items", headers=headers, data={"dish_id": "D0001", "qty": 1})
        assert response.ok, response.text()
        page.reload()
        page.get_by_role("button", name="Cart, 1 item").click()
        pairings = page.get_by_role("region", name="Meal recommendations")
        expect(pairings.get_by_role("heading", name="Complete your meal")).to_be_visible()
        suggestion = pairings.get_by_role("button", name="Add recommended", exact=False).first
        expect(suggestion).to_be_enabled()
        assert page.request.get(base+"/api/cart", headers=headers).json()["cart"]["items"][0]["qty"] == 1
        suggestion.click()
        expect(page.get_by_role("button", name="Cart, 2 items")).to_be_visible()
        assert page.request.get(base+"/api/orders", headers=headers).json()["orders"] == []
        assert page.evaluate("document.documentElement.scrollWidth <= window.innerWidth + 1"), "pairings horizontal overflow"
        page.get_by_role("button", name="Review & place order").click()
        expect(page.get_by_text("Preview — confirm?")).to_be_visible()
        assert page.request.get(base+"/api/orders", headers=headers).json()["orders"] == []
        page.get_by_role("button", name="Yes, place order", exact=True).click()
        expect(page.get_by_role("button", name="Track order", exact=True)).to_be_visible()
        page.get_by_role("button", name="Track order", exact=True).click()
        expect(page.get_by_role("heading", name="Your orders")).to_be_visible()
        expect(page.get_by_role("list", name="Order status: PLACED")).to_be_visible()
        assert page.evaluate("document.documentElement.scrollWidth <= window.innerWidth + 1"), "horizontal overflow"
        page.once("dialog", lambda dialog: dialog.accept())
        page.get_by_role("button", name="Cancel order", exact=True).click()
        expect(page.get_by_text("Cancelled", exact=True)).to_be_visible()
        # The separate photo-browser page uses the same live pairing service.
        response = page.request.post(base + "/api/cart/items", headers=headers, data={"dish_id": "D0001", "qty": 1})
        assert response.ok, response.text()
        page.goto(base + "/browse")
        expect(page.get_by_role("region", name="Meal recommendations").get_by_role("heading", name="Complete your meal")).to_be_visible()
        page.get_by_role("button", name="Open live cart").click()
        browse_rec = page.get_by_role("region", name="Meal recommendations").get_by_role("button", name="Add recommended", exact=False).first
        expect(browse_rec).to_be_enabled()
        browse_rec.click()
        expect(page.get_by_role("button", name="Open live cart")).to_contain_text("2 items")
        assert len(page.request.get(base+"/api/orders", headers=headers).json()["orders"]) == 1
        assert page.evaluate("document.documentElement.scrollWidth <= window.innerWidth + 1"), "browse horizontal overflow"
        assert not errors, errors
        print(f"PASS browser {width}px: setup, pairings, preview, consent, tracking, cancellation, no overflow")
        page.close()
    browser.close()
