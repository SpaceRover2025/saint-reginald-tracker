# Saint Reginald's Christmas Tracker

A public Christmas Eve flight simulation for 2026. Saint Reginald flies to 1,220 delivery stops on a satellite globe. Search the schedule by city, state, province or country. Choose a stop to see it on the globe. Select **Find Saint Reginald** to return to the sleigh.

## Publish on GitHub Pages

1. Choose a GitHub repository you control. A new repository avoids replacing an existing website.
2. Put **the contents of this folder** in the publishing branch. The repository root should contain `index.html`, `style.css`, `credits.txt`, `.nojekyll`, `assets/`, `vendor/`, and `js/`. Keep the directories and filenames intact. If using the ZIP, extract it first.
3. In the repository, open **Settings → Pages**. Under **Build and deployment**, choose **Deploy from a branch**. Select the branch containing these files, usually `main`, and **/(root)**. Save.
4. Wait for the Pages deployment to finish. Use **Visit site** and test the resulting URL in a signed-out browser. Check that the globe appears, Schedule opens, and a selected stop is visible. GitHub says publishing changes can take up to 10 minutes.

Site files use relative paths, so a project site at `https://USERNAME.github.io/REPOSITORY/` works without a custom domain. No build command, external APIs, accounts for visitors, or access tokens are required. Publishing makes the site assets, including the displayed cat image, accessible to visitors. Keep unrelated photos and project files out of the repository.

[GitHub Pages setup guide](https://docs.github.com/en/pages/getting-started-with-github-pages/creating-a-github-pages-site)

## Preview and controls

Serve this folder over HTTP, for example with `python -m http.server 8080 --bind 127.0.0.1` from its root if Python is installed. Open `http://127.0.0.1:8080/`. Opening the source `index.html` directly can block its JavaScript modules.

- **Follow** opens with the whole team in view. Four pairs of cats follow the red-nosed leader. Drag to orbit the camera, or zoom in for a closer view of Saint Reginald. The whole team stays the same size relative to Earth. Zoom out and the team fades into a pulsing locator. With reduced motion enabled, the locator stays steady.
- **Cinematic** follows the flight from **Chase**, **Side view**, **Front view** or **Overhead**. Choose **Auto** to cycle through those shots every 20 seconds. The camera glides for four seconds per change unless reduced motion is enabled. Picking a fixed angle stops the cycle. The selection survives a refresh in the same tab. Select **Exit cinematic**, press Escape or choose a scheduled stop to unlock the camera.
- **Explore globe** lets you drag the map, zoom toward a point with the wheel or double-click, and rotate with Shift + drag. On touchscreens, pinch to zoom and twist two fingers to rotate. The zoom buttons support holding as well as tapping. This view uses the locator at any distance so the team leaves the close-up map clear. If the sleigh is on the far side of Earth, use **Find Saint Reginald** to bring it back into view.
- Select the **compass** or press **N** with the globe focused to face north. In Follow, this opens a north-up view centered on Saint Reginald. In Explore, it preserves the center and zoom. Use the arrow keys and plus or minus to move and zoom. **Home** or **Find Saint Reginald** returns to Follow.
- The solid gold line starts at launch and traces the full path flown. The bright end shows recent travel. Translucent turquoise dots connect the current position only to the next stop. Zoom in for short local hops. After landing, the completed trail remains without a projected leg.

Change distance units in **About**. The map needs WebGL 2. The schedule and flight statistics remain available if the renderer cannot load.

## Livestream view

Add `#stream` to the tracker URL to open Cinematic with navigation and camera buttons hidden. The stream remembers its own angle in the same tab. For automatic camera moves, use `https://USERNAME.github.io/REPOSITORY/#stream/auto` as a 1920 × 1080 browser source. You can also start on a specific shot with `#stream/chase`, `#stream/side`, `#stream/front` or `#stream/above`. An explicit preset takes priority on reload. The flight status, UTC clock, route and counters remain visible. The stream view uses the same scheduled flight as the regular page.

For local streaming, open `Saint-Reginald-Auto-Stream.html` in Chrome for rotating shots or `Saint-Reginald-Stream.html` for a fixed camera. Keep the tab visible and the computer awake during recording. The local file follows the computer clock. Move the pointer or tap for controls. They fade after three seconds of inactivity. If a button has keyboard focus, click the globe to clear that focus. Escape exits cinematic view. Refreshing the stream page restores it.

Select the music notes in the regular tracker header to play or pause TRG Banks' Christmas Album. About includes a volume slider on supported devices. Music starts off and loops after all eleven tracks. Stream mode hides the player. Use the separate looping music source in OBS for broadcast audio.

## Flight and data

- **Takeoff** is December 24, 2026 at 09:00 UTC (3 AM CST).
- **First delivery** is Kiritimati at 10:00 UTC, midnight on Christmas Day there.
- **Return** is December 25 at 12:00 UTC (6 AM CST). The site shows the completed flight after that time.

The schedule is specific to Christmas 2026. Every browser computes the flight from the UTC clock. The site checks its host's HTTP Date header for major device clock errors when available. The schedule uses precomputed destination offsets for this event, so local arrival times remain consistent on devices with older time zone data.

`js/route.js` holds the checkpoints. `js/flight.js` computes great-circle movement, ten-second deliveries, and cumulative simulated statistics. `js/trails.js` derives both routes from the same schedule, including when someone joins late. `js/labels.js` and `js/cities.js` add geographic context. Extra map labels are not scheduled stops.

The Earth uses pre-rendered satellite mosaics. At closer zoom, `js/detail.js` requests higher-resolution day and night imagery from `assets/detail/`. The base maps stay in use if additional files cannot load or the visitor has enabled a supported data saver. The lighting and delivery counts are illustrative.

See [credits and licenses](./credits.txt) for data and image sources. Before using the site for another year, update the flight dates, verify each local UTC offset, and review the text and schedule.
