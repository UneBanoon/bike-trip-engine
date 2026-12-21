# Bike Trip Engine

A browser app for planning bikepacking trips. Load a route GPX, set how far you want to ride each day and how strong a climber you are, and it splits the route into days, estimates ride times and builds an itinerary like the trip spreadsheets in the Bikepacking folder.

Everything runs in the browser. Trips are saved in the browser's local storage and can be exported as a trip file.

## What it does

- **Route import.** GPX tracks or routes (RideWithGPS, Komoot, Garmin). The route is resampled every 50 m and climbing is summed on lightly smoothed elevations, which lands close to RideWithGPS totals.
- **Stops and segments.** GPX waypoints and waypoint CSVs (`name, lat, lon`) are snapped to the route. If the route passes a waypoint more than once, it becomes a stop on each pass. Names tagged `[s]` or `[AS]` count as all services and `[NS]` as none, and words like *water*, *grocery*, *hotel* and *camp* set single services. You can also add stops by clicking the map or the elevation profile.
- **Auto day planner.** Each day aims at a target *effort distance*: real km plus the time cost of climbing, turned into flat km. A climbing ability multiplier (1.00 = your past rides) scales the climbing cost. The planner fills each day to its target and prefers to finish at stops with the services you ask for. You can pin a day's end point, nudge it, set per-day targets and add rest days, and the other days re-plan around your changes.
- **Speed model.** Ride time is `127.9 s/km + 3.44 s per m climbed − 0.56 s per m descended`, fitted on the 1 km bins of the Le Tigre and Tree to Sea rides (same data as `Speed & Time.R`). On those rides about 37 m of climbing costs as much time as one flat km. You can refit it by uploading timed GPX or TCX rides, or the combined TCX CSV.
- **Exports.** An Excel itinerary with Segments, Days and Settings sheets, a full GPX with stops, per-day GPX files, a printable route book and a trip JSON file.

## Development

```bash
npm install
npm run dev      # local dev server
npm test         # engine unit tests
npm run build    # type-check and build into docs/ for GitHub Pages
```

The planning logic is in `src/engine/` and has no UI code. The React screens are in `src/ui/`.

## Hosting

`npm run build` writes the site to `docs/`. GitHub Pages can serve either the repo root (which forwards to `docs/`) or `/docs` directly. The app source HTML is `app/index.html`.
