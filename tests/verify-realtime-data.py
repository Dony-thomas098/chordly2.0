import time
from playwright.sync_api import sync_playwright

def run():
    with sync_playwright() as p:
        browser = p.chromium.launch(channel="msedge", headless=True)
        context = browser.new_context(viewport={"width": 1440, "height": 900})
        page = context.new_page()

        print("1. Loading http://localhost:3000...")
        page.goto("http://localhost:3000")
        page.wait_for_load_state("networkidle")
        time.sleep(1)

        # Check initial Music Insight numbers
        insight_numbers = page.locator("span[class*='insightNumber']").all_text_contents()
        insight_labels = page.locator("span[class*='insightLabel']").all_text_contents()
        activity_subtitle = page.locator("span[class*='activitySubtitle']").text_content()
        print(f"Initial Insight Numbers: {insight_numbers}")
        print(f"Initial Insight Labels: {insight_labels}")
        print(f"Initial Activity Subtitle: {activity_subtitle}")

        assert len(insight_numbers) == 3, f"Expected 3 stat numbers, got {len(insight_numbers)}"
        total_songs = int(insight_numbers[0])
        total_folders = int(insight_numbers[1])
        total_setlists = int(insight_numbers[2])
        assert total_songs >= 15, f"Expected total songs >= 15, got {total_songs}"
        assert total_folders >= 4, f"Expected folders >= 4, got {total_folders}"
        assert total_setlists >= 3, f"Expected setlists >= 3, got {total_setlists}"
        assert "opened today" in activity_subtitle, f"Activity subtitle missing opened today: {activity_subtitle}"

        # Check initial Recently Opened items
        recent_titles = page.locator("span[class*='songTitle']").all_text_contents()
        print(f"Initial Recently Opened Titles: {recent_titles}")
        assert "Karthave Kaniyaname" in recent_titles
        assert "Ente Jeevane" in recent_titles

        # Check Folder card counts
        folder_counts = page.locator("p[class*='folderItemCount']").all_text_contents()
        print(f"Initial Folder Counts: {folder_counts}")
        assert any("Charts" in c for c in folder_counts)

        # Capture initial desktop screenshot
        page.screenshot(path="C:/Users/Lenovo/.gemini/antigravity/brain/121af2d9-ece8-4eae-aa35-cda19d5310f6/desktop-realtime-initial.png")

        # Test Lyrics mode switch
        print("2. Switching to Lyrics mode...")
        page.locator("button:has-text('Lyrics')").first.click()
        time.sleep(0.5)
        lyric_labels = page.locator("span[class*='insightLabel']").all_text_contents()
        lyric_activity = page.locator("span[class*='activitySubtitle']").text_content()
        print(f"Lyrics Mode Labels: {lyric_labels}")
        print(f"Lyrics Mode Activity: {lyric_activity}")
        assert "Total Lyrics" in lyric_labels[0]
        assert "lyrics opened today" in lyric_activity

        # Switch back to Chords mode
        page.locator("button:has-text('Chords')").first.click()
        time.sleep(0.5)

        # Test opening a song from Recently Opened
        print("3. Clicking Recently Opened song 'Ente Jeevane'...")
        page.locator("li[class*='recentItem']:has-text('Ente Jeevane')").click()
        time.sleep(1)
        # Verify viewer opened
        header_text = page.text_content("body")
        assert "Ente Jeevane" in header_text, "Song viewer did not open for Ente Jeevane"
        print("Song viewer opened successfully for Ente Jeevane.")

        # Return home: first exit viewer to library, then click Home
        page.locator("button[aria-label='Back to Library']").click()
        time.sleep(0.5)
        page.locator("button:has-text('Home')").first.click()
        time.sleep(1)

        # Verify Ente Jeevane is now at index 0 of Recently Opened!
        updated_recent_titles = page.locator("span[class*='songTitle']").all_text_contents()
        print(f"Recently Opened after clicking Ente Jeevane: {updated_recent_titles}")
        assert updated_recent_titles[0] == "Ente Jeevane", f"Expected 'Ente Jeevane' at top, got {updated_recent_titles[0]}"

        # Test creating a new song and verifying real-time increment
        print("4. Testing New Song creation & real-time counter increment...")
        page.locator("span:has-text('New Song')").first.click()
        time.sleep(1)

        # In ChordEditor: type Title, Key, BPM and save
        title_input = page.locator("input[placeholder='Song Title...']")
        title_input.fill("Living Hope (Acoustic Realtime)")
        
        # Save song
        save_btn = page.locator("button:has-text('Save')").first
        save_btn.click()
        time.sleep(1)
        print("Song saved in ChordEditor.")

        # Exit editor / back to library
        exit_btn = page.locator("button[aria-label='Back to Library']")
        exit_btn.click()
        time.sleep(0.5)

        # Return Home
        page.locator("button:has-text('Home')").first.click()
        time.sleep(1)

        # Verify Music Insight Total Songs incremented!
        new_insight_numbers = page.locator("span[class*='insightNumber']").all_text_contents()
        print(f"Music Insight numbers after new song: {new_insight_numbers}")
        new_total_songs = int(new_insight_numbers[0])
        assert new_total_songs == total_songs + 1, f"Expected {total_songs + 1}, got {new_total_songs}"

        # Verify newly created song is at the top of Recently Opened!
        new_recent_titles = page.locator("span[class*='songTitle']").all_text_contents()
        print(f"Recently Opened after new song: {new_recent_titles}")
        assert new_recent_titles[0] == "Living Hope (Acoustic Realtime)"

        # Take screenshots across viewports
        # 1. Desktop
        page.screenshot(path="C:/Users/Lenovo/.gemini/antigravity/brain/121af2d9-ece8-4eae-aa35-cda19d5310f6/desktop-realtime-updated.png")
        print("Desktop screenshot saved.")

        # 2. Tablet Portrait (768x1024)
        page.set_viewport_size({"width": 768, "height": 1024})
        time.sleep(0.5)
        page.screenshot(path="C:/Users/Lenovo/.gemini/antigravity/brain/121af2d9-ece8-4eae-aa35-cda19d5310f6/tablet-portrait-realtime.png")
        print("Tablet Portrait screenshot saved.")

        # 3. Mobile Phone (390x844)
        page.set_viewport_size({"width": 390, "height": 844})
        time.sleep(0.5)
        page.screenshot(path="C:/Users/Lenovo/.gemini/antigravity/brain/121af2d9-ece8-4eae-aa35-cda19d5310f6/phone-realtime.png")
        print("Mobile Phone screenshot saved.")

        print("ALL REALTIME DATA TESTS PASSED PERFECTLY!")
        browser.close()

if __name__ == "__main__":
    run()
