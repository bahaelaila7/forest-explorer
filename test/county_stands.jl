# The stands of a county on the server's side, checked without a server (standmap g37_county_layers.py): the index and a county's layer are
# served from the counties' folder, nothing else is; a county's stand finds its cohorts in its county's file, read when asked for and kept for
# the last few counties; a stand of the areas in public/stands is looked up as before. Exit code 0 and COUNTY_STANDS_DONE: passed.
#   julia --project=apps/forest-explorer --threads=1 apps/forest-explorer/test/county_stands.jl
using ForestExplorer
const FE = ForestExplorer
import JSON3
fails = 0
check(name, ok, detail = "") = (println(ok ? "PASS " : "FAIL ", name, detail == "" ? "" : " — $detail"); ok || (global fails += 1))
dir = mktempdir(); was = FE.COUNTY_STANDS_DIR[]; FE.COUNTY_STANDS_DIR[] = dir
body(r) = String(copy(r.body))
r0 = FE._county_stands_file("index.json")
check("no folder's index: no county", r0.status == 200 && isempty(JSON3.read(body(r0)).counties))
geoids = [12003, 12023, 12047, 12121, 12125, 13001]
for g in geoids
    write(joinpath(dir, "$(g).geojson"), """{"type":"FeatureCollection","features":[{"type":"Feature","geometry":null,"properties":{"stand_id":$(g * 1_000_000 + 7),"county":"$(g)"}}]}""")
    write(joinpath(dir, "$(g)_cohorts.ae.json"), """{"fields":["sym","age","tph","qmd_cm","ht_m","cr"],"stands":{"$(g * 1_000_000 + 7)":[["PITA",20,500.0,15.0,12.0,0.4]],"$(g * 1_000_000 + 8)":[["_H",30,$(g).0,20.0,15.0,0.5]]},"records":{"$(g * 1_000_000 + 7)":{"age":41.5,"planted_chance":0.37},"$(g * 1_000_000 + 8)":{"planted_chance":0.0}}}""")
end
write(joinpath(dir, "index.json"), """{"id_step":1000000,"counties":[{"geoid":"12003","name":"Baker","state":"FL","bounds":[-82.5,30.1,-82.0,30.6],"stands":1}]}""")
r1 = FE._county_stands_file("index.json"); r2 = FE._county_stands_file("12003.geojson?x=1"); 
check("the index and a county's layer are served", r1.status == 200 && JSON3.read(body(r1)).counties[1].geoid == "12003" && r2.status == 200 && JSON3.read(body(r2)).features[1].properties.stand_id == 12003000007)
check("anything else is not found: another name, a path, a county without a layer, the cohorts file",
      all(f -> FE._county_stands_file(f).status == 404, ["../index.json", "12003.geojson.bak", "99999.geojson", "12003_cohorts.ae.json", "1200.geojson", "x/12003.geojson"]))
rows = FE._gen_rows("generative-ae", 12003000007)
check("a county's stand finds its cohorts in its county's file", rows !== nothing && String(rows[1][1]) == "PITA" && Float64(FE._gen_rows("generative-ae", 13001000008)[1][3]) == 13001.0)
check("a stand that is not in its county's file, a county without a file: nothing", FE._gen_rows("generative-ae", 12003000099) === nothing && FE._gen_rows("generative-ae", 12999000007) === nothing)
check("the other stands source has no county files", FE._gen_rows("generative", 12003000007) === nothing)
for g in geoids; FE._gen_rows("generative-ae", g * 1_000_000 + 7); end
check("the last few counties are kept, the older ones let go", length(FE._COUNTY_COHORTS) == FE.COUNTY_KEEP && sort(collect(keys(FE._COUNTY_COHORTS))) == sort(geoids[end - FE.COUNTY_KEEP + 1:end]) &&
      FE._gen_rows("generative-ae", 12003000007) !== nothing && length(FE._COUNTY_COHORTS) == FE.COUNTY_KEEP)
sleep(1.1); write(joinpath(dir, "13001_cohorts.ae.json"), """{"stands":{"13001000007":[["QUNI",9,1.0,2.0,3.0,0.1]]}}""")
check("a county's file that changed is read again", String(FE._gen_rows("generative-ae", 13001000007)[1][1]) == "QUNI" && FE._gen_rows("generative-ae", 13001000008) === nothing)
check("a stand of the areas beside the server's files is looked up as before", FE._gen_rows("generative-ae", 999_999) === get(FE._gen_cohorts("generative-ae"), 999_999, nothing))
g = FE.Aoi.geom_from_geojson("""{"type":"Polygon","coordinates":[[[-82.31,30.30],[-82.30,30.30],[-82.30,30.31],[-82.31,30.31],[-82.31,30.30]]]}""")
st = FE._gen_stand(12003000007, g, "generative-ae")
check("a county's stand as a plot of the engines: its id, its cohorts, its place", st.cn == "stand:12003000007" && st.cohorts !== nothing && st.cohorts[1]["sym"] == "PITA" && st.cohorts[1]["tph"] == 500.0 && st.acres > 0 && -83 < st.site.lon < -82)
check("a county's stand carries its age from the file's records; a stand without a record, a stand of another source: none",
      st.stand_age == 41.5 && st.planted_chance == 0.37 && FE._gen_age("generative-ae", 12003000008) === nothing && FE._gen_record("generative-ae", 12003000008, :planted_chance) == 0.0 &&
      FE._gen_record("generative", 12003000007, :planted_chance) === nothing && FE._gen_age("generative", 12003000007) === nothing && FE._gen_age("generative-ae", 999_999) === nothing &&
      FE._gen_age("generative-ae", 13001000007) === nothing)                                  # (that county's file was written again without records)
recs = FE.PanEngine._plot_records(["stand:1", "stand:2"], Dict("stand:1" => 3.0, "stand:2" => 4.0), nothing, Dict("stand:1" => Any[], "stand:2" => Any[]); stand_age = Dict("stand:1" => 41.5), planted_chance = Dict("stand:2" => 0.0))
check("the plot records give the engines the age and the chance of planted of the stands that have one", recs[1]["stand_age"] == 41.5 && !haskey(recs[2], "stand_age") && recs[2]["planted_chance"] == 0.0 && !haskey(recs[1], "planted_chance") && !haskey(FE.PanEngine._plot_records(["a"], Dict("a" => 1.0), nothing)[1], "stand_age"))
# ---- the tiled layer of all counties (standmap G59): byte ranges of one file, never the whole of it
hd(r, k) = (i = findfirst(h -> lowercase(String(h[1])) == lowercase(k), r.headers); i === nothing ? "" : String(r.headers[i][2]))
check("no tiled file: not found (a range or none)", FE._county_tiles_range("bytes=0-9").status == 404 && FE._county_tiles_range("").status == 404 && FE._county_stands_file("stand_tiles.json").status == 404)
bytes = UInt8[UInt8(i % 251) for i in 0:9999]; write(joinpath(dir, "stands.pmtiles"), bytes)
ra = FE._county_tiles_range("bytes=0-126"); rb = FE._county_tiles_range("bytes=4000-4099"); rc = FE._county_tiles_range("bytes=9990-"); rd = FE._county_tiles_range("bytes=9990-20000")
check("a range is those bytes exactly, with its place and the file's length (206)",
      ra.status == 206 && copy(ra.body) == bytes[1:127] && hd(ra, "Content-Range") == "bytes 0-126/10000" && rb.status == 206 && copy(rb.body) == bytes[4001:4100] && hd(rb, "Content-Range") == "bytes 4000-4099/10000" &&
      hd(rb, "Accept-Ranges") == "bytes" && !isempty(hd(rb, "ETag")))
check("an open range and a range past the end stop at the file's end", rc.status == 206 && copy(rc.body) == bytes[9991:10000] && hd(rc, "Content-Range") == "bytes 9990-9999/10000" && rd.status == 206 && copy(rd.body) == bytes[9991:10000])
check("a request without a range is refused: the file is never read whole", (r = FE._county_tiles_range(""); r.status == 400 && length(r.body) < 300 && JSON3.read(body(r)).bytes == 10000))
check("a range that starts past the end, runs backwards, is a suffix, a list or not a range: 416 with the file's length",
      all(x -> (r = FE._county_tiles_range(x); r.status == 416 && hd(r, "Content-Range") == "bytes */10000" && isempty(r.body)), ["bytes=10000-10010", "bytes=50-40", "bytes=-100", "bytes=0-9,20-29", "items=0-9", "bytes=a-b", "bytes=0-9 "[1:9] * "x"]))
write(joinpath(dir, "stands.pmtiles"), zeros(UInt8, FE.TILES_MAX_RANGE + 10))
check("a range longer than the limit is refused, one at the limit is served", FE._county_tiles_range("bytes=0-$(FE.TILES_MAX_RANGE)").status == 416 && length(FE._county_tiles_range("bytes=5-$(FE.TILES_MAX_RANGE + 4)").body) == FE.TILES_MAX_RANGE)
rm(joinpath(dir, "stands.pmtiles")); write(joinpath(dir, "stand_tiles.json"), """{"file":"stands.pmtiles","minzoom":10}"""); write(joinpath(dir, "counties_overview.geojson"), """{"type":"FeatureCollection","features":[]}""")
check("the tiled layer's record and the counties' overview are served; the tiled file itself is not served by name", JSON3.read(body(FE._county_stands_file("stand_tiles.json"))).minzoom == 10 &&
      FE._county_stands_file("counties_overview.geojson?v=2").status == 200 && FE._county_stands_file("stands.pmtiles").status == 404 && FE._county_stands_file("counties_outline.geojson").status == 404)
write(joinpath(dir, "counties_outline.geojson"), """{"type":"FeatureCollection","features":[]}""")
check("the county outlines of the map tools are served", FE._county_stands_file("counties_outline.geojson").status == 200)
# ---- a request simulated polygon by polygon: every polygon with its own vegetation (stands and drawn patches together)
sqj(x) = JSON3.read("""{"type":"Polygon","coordinates":[[[$x,30.0],[$(x+0.01),30.0],[$(x+0.01),30.01],[$x,30.01],[$x,30.0]]]}""")
ent(id, veg = nothing) = veg === nothing ? (; id, geometry = sqj(-82.0 - 0.02 * abs(id % 7))) : (; id, geometry = sqj(-82.0 - 0.02 * abs(id % 7)), vegetation = veg)
u = FE._stand_units([ent(12003000007, "generative-ae"), ent(-1), ent(12003000009, "source"), ent(5, "generative")], "treemap")
check("the polygons of a request: each its own vegetation, a patch (id below zero) and \"source\" read from the vegetation source, the order kept",
      [(a[1], a[3]) for a in u] == [(12003000007, "generative-ae"), (-1, "treemap"), (12003000009, "treemap"), (5, "generative")] && all(a -> FE.ArchGDAL.geomarea(a[2]) > 0, u))
check("a polygon that names no vegetation takes the request's", [a[3] for a in FE._stand_units([ent(7), ent(8, "treemap")], "generative-ae")] == ["generative-ae", "treemap"])
fails_with(f, word) = try f(); false catch e; occursin(word, sprint(showerror, e)) end
check("refused: an unknown vegetation, a patch asked for cohorts of its own, the same id twice, none or too many polygons",
      fails_with(() -> FE._stand_units([ent(7, "landfire")]), "unknown vegetation") && fails_with(() -> FE._stand_units([ent(-2, "generative-ae")]), "not a delineated stand") &&
      fails_with(() -> FE._stand_units([ent(-1)], "generative"), "not a delineated stand") && fails_with(() -> FE._stand_units([ent(7), ent(7)]), "same id") &&
      fails_with(() -> FE._stand_units([]), "select 1") && fails_with(() -> FE._stand_units([ent(i) for i in 1:(FE.MAX_STANDS + 1)]), "select 1"))
FE.COUNTY_STANDS_DIR[] = was
# ---- converted ground: the tile colours and the explanation at a point (standmap g23c `reasons`, g31 `reasons`)
let C = FE.Color, clear = C.RGBA{C.N0f8}(0, 0, 0, 0)
    img = FE._land_image(UInt8[0 1; 2 3], "converted"); imb = FE._land_image(UInt8[0 1; 2 3], "bare")
    check("land tiles: converted ground alone in the converted tile, bare ground alone in the bare tile", img[2, 2] == FE.CONVERTED_RGBA && count(==(clear), img) == 3 && imb[2, 1] == FE.BARE_RGBA && count(==(clear), imb) == 3)
    ri = FE._reason_image(UInt8[0x00 0x07; 0x25 0xff; 0x31 0x0f])            # (0x25: explanation 5, last seen index 2; 0x0f: a code without a colour)
    check("converted tiles with explanations: a colour per explanation whatever the year bits, clear where none or no data, grey for an unknown code",
          ri[1, 1] == clear && ri[2, 2] == clear && ri[1, 2] == FE.REASON_RGBA[0x07] && ri[2, 1] == FE.REASON_RGBA[0x05] && ri[3, 1] == FE.REASON_RGBA[0x01] && ri[3, 2] == FE.CONVERTED_RGBA && length(unique(values(FE.REASON_RGBA))) == 9)
    rs = JSON3.read("""{"last_seen":["now","2016","2014","2001","none of them"],"names":{"5":"cleared, now cropland","7":"farm type, no clearing on record"},"why":{"7":"an earlier year reads trees"}}""")
    d = FE._reason_decode(0x27, rs); d5 = FE._reason_decode(0x05, rs); d9 = FE._reason_decode(0x49, rs)
    check("an explanation in words: its name, its text, and when the ground last stood with trees", d.code == 7 && d.name == "farm type, no clearing on record" && d.why == "an earlier year reads trees" && d.last_seen == "2014" &&
          d5.name == "cleared, now cropland" && d5.last_seen == "now" && d5.why == "" && d9.name == "converted" && d9.last_seen == "none of them", string(d, d5, d9))
    check("no explanation for no code, for no data, or without the source's table", FE._reason_decode(0x00, rs) === nothing && FE._reason_decode(0xff, rs) === nothing && FE._reason_decode(0x07, nothing) === nothing)
    tif = joinpath(dir, "cls.asc")                                           # a 4 x 3 grid of classes in geographic coordinates, written as text: pixels of 0.01 degree from (-83, 31)
    write(tif, "ncols 4\nnrows 3\nxllcorner -83.0\nyllcorner 30.97\ncellsize 0.01\nNODATA_value 255\n0 1 2 3\n3 3 1 1\n2 0 0 39\n")
    write(joinpath(dir, "cls.prj"), """GEOGCS["GCS_WGS_1984",DATUM["D_WGS_1984",SPHEROID["WGS_1984",6378137.0,298.257223563]],PRIMEM["Greenwich",0.0],UNIT["Degree",0.0174532925199433]]""")
    ctx = FE.Raster.RasterCtx(tif); at(c, r) = Int(FE.Raster.class_at(ctx, -83.0 + 0.01 * (c - 0.5), 31.0 - 0.01 * (r - 0.5)))
    check("the class at a point: the pixel the point lies in, row by row; no data outside the raster", [at(c, r) for r in 1:3 for c in 1:4] == [0, 1, 2, 3, 3, 3, 1, 1, 2, 0, 0, 0x27] && at(5, 1) == 255 && at(1, 4) == 255,
          string([at(c, r) for r in 1:3 for c in 1:4], " ", at(5, 1), " ", at(1, 4)))
end
println("COUNTY_STANDS_DONE ", fails, " failed"); exit(fails == 0 ? 0 : 1)
