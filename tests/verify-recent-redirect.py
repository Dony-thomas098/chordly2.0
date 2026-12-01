import time
from playwright.sync_api import sync_playwright

def run():
    with sync_playwright() as p:
        browser = p.chromium.launch(channel="msedge", headless=True)
        context = browser.new_context(viewport={"width": 1440, "height": 900})
        page = context.new_page()

        print("--- TEST 1: Open from Recently Opened -> redirects to Home on close ---")
        page.goto("http://localhost:3000")
        page.wait_for_load_state("networkidle")
        time.sleep(1)

        # Confirm we are on Home page
        assert page.locator("span[class*='greetingNameText']").is_visible(), "Home page greeting not visible"
        print("Confirmed on Home page.")

        # Click a song from Recently Opened: "Karthave Kaniyaname"
        print("Clicking 'Karthave Kaniyaname' in Recently Opened...")
        recent_item = page.locator("li[class*='recentItem']:has-text('Karthave Kaniyaname')")
        recent_item.click()
        time.sleep(1)

        # Verify ChordViewer is open
        assert page.locator("button[aria-label='Back to Home']").is_visible(), "Back to Home button not visible in ChordViewer!"
        assert page.locator("span[class*='breadcrumbActive']:has-text('Karthave Kaniyaname')").is_visible(), "Breadcrumb active not showing song title"
        crumb_text = page.locator("span[class*='breadcrumbCrumb']").first.text_content()
        print(f"ChordViewer top breadcrumb: '{crumb_text}'")
        assert "Home" in crumb_text, f"Expected 'Home' in breadcrumbs, got '{crumb_text}'"

        # Capture screenshot of ChordViewer opened from Recent
        page.screenshot(path="C:/Users/Lenovo/.gemini/antigravity/brain/121af2d9-ece8-4eae-aa35-cda19d5310f6/opened-from-recent-chords.png")
        print("Screenshot saved: opened-from-recent-chords.png")

        # Now click the back button: MUST redirect to Home page, NOT library!
        print("Clicking back button '←' in ChordViewer...")
        page.locator("button[aria-label='Back to Home']").click()
        time.sleep(1)

        # Verify redirected directly to HOME page!
        assert page.locator("span[class*='greetingNameText']").is_visible(), "Did NOT redirect to Home page! Home greeting missing."
        assert page.locator("section[aria-label='Quick Actions']").is_visible(), "Quick actions on Home not visible"
        print("PASS: Closing song opened from Recently Opened redirected to HOME page!")

        page.screenshot(path="C:/Users/Lenovo/.gemini/antigravity/brain/121af2d9-ece8-4eae-aa35-cda19d5310f6/redirected-to-home-on-close.png")

        print("\n--- TEST 2: Open from inside Library -> redirects to Library on close (rule ONLY for recent) ---")
        # Navigate to Worship folder in Library
        print("Clicking Worship folder card on Home...")
        page.locator("div[class*='folderCard']:has-text('Worship')").first.click()
        time.sleep(1)

        # Verify we are in Library view (Library sidebar or folder header visible)
        assert page.locator("h2:has-text('Worship')").first.is_visible(), "Worship folder title not visible in Library"
        print("Inside Library Worship folder.")

        # Click a song row inside the Library: "Grace Alone"
        print("Opening 'Grace Alone' from inside the Library song list...")
        page.locator("div[class*='songRow']:has-text('Grace Alone')").first.click()
        time.sleep(1)

        # Verify ChordViewer is open, but this time back button is 'Back to Library'
        assert page.locator("button[aria-label='Back to Library']").is_visible(), "Expected 'Back to Library' when opened from library"
        crumb_lib = page.locator("span[class*='breadcrumbCrumb']").first.text_content()
        print(f"ChordViewer top breadcrumb when opened from Library: '{crumb_lib}'")
        assert "Library" in crumb_lib, f"Expected 'Library' in breadcrumb, got '{crumb_lib}'"

        # Click back button: MUST return to Library, NOT Home!
        print("Clicking back button '←' in ChordViewer...")
        page.locator("button[aria-label='Back to Library']").click()
        time.sleep(1)

        # Verify we are back in Library (Worship folder), NOT Home
        assert page.locator("h2:has-text('Worship')").first.is_visible(), "Did not return to Library Worship folder!"
        assert not page.locator("section[aria-label='Quick Actions']").is_visible(), "Should NOT be on Home page!"
        print("PASS: Closing song opened from Library returned to Library folder!")

        print("\n--- TEST 3: Lyrics mode on Home -> Open from Recent opens chords & returns to Home ---")
        # Go Home
        page.locator("button:has-text('Home')").first.click()
        time.sleep(1)
        # Switch to Lyrics mode
        page.locator("button:has-text('Lyrics')").first.click()
        time.sleep(0.5)

        # Click "Ente Jeevane" in Recently Opened
        print("In Lyrics mode, clicking 'Ente Jeevane' in Recently Opened...")
        page.locator("li[class*='recentItem']:has-text('Ente Jeevane')").click()
        time.sleep(1)

        # Verify chords view opened
        assert page.locator("button[aria-label='Back to Home']").is_visible(), "Back to Home button not visible in ChordViewer"
        assert page.locator("text=Intro").first.is_visible() or page.locator("span[class*='keyBadge']").is_visible(), "Chords not visible"
        print("PASS: Opened from recent in Lyrics mode correctly opened chords!")

        # Click back button -> returns to Home!
        page.locator("button[aria-label='Back to Home']").click()
        time.sleep(1)
        assert page.locator("span[class*='greetingNameText']").is_visible(), "Failed to redirect to Home"
        print("PASS: Redirected back to Home on close!")

        print("\nALL RECENT OPEN & CLOSE REDIRECT TESTS PASSED!")
        browser.close()

if __name__ == "__main__":
    run()
