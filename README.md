# Bicentennial Trail Planner

Route planner for the trails in Far North Bicentennial Park, Anchorage.

- **Trail planning**: click a start, then click trails in the order you want to do them.
- **Shortest route**: pick any set of trails and get the shortest route that covers all of them.

Both give distance, climb, an elevation profile, a list of the trails in order and a GPX file.

## Updating the trails

The trails are in `trails.geojson` (WGS 1984, with Z values). To replace them from ArcGIS Pro:

1. Run **Interpolate Shape** on the trail layer with the Living Atlas *Terrain* surface and *Interpolate Vertices Only* checked.
2. Run **Features To JSON** on the result with *Output to GeoJSON*, *Project to WGS_1984* and *Include Z values* checked.
3. Name the file `trails.geojson` and upload it here over the old one.

The page uses the fields `Label`, `Name` (when `Label` is empty) and `Trail_Type`. Trails only connect where they share a vertex.

## Files

- `index.html`, `style.css`: the page
- `network.js`: turns the trails into a network of junctions and pieces
- `solver.js`: finds the shortest route
- `map.js`: map, basemaps and trail lines
- `route.js`: stats, elevation profile, playback and GPX, used by both tabs
- `planning.js`, `shortest.js`: the two tabs
- `app.js`: loads the trails and switches tabs

To run it on your own computer, start a web server in this folder (`python -m http.server`) and open http://localhost:8000.

Map by [Leaflet](https://leafletjs.com). Basemaps from Esri and USGS.
