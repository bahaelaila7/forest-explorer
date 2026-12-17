# The server's own answers, for the streamed version's test (test/stream_engine.js): its functions are called here, no server is started.
#   julia --project=. --threads=1 test/stream_reference.jl OUT_FOLDER        (TREEMAP_DATA, FE_RASTER_SOURCES, FIA_TRAJ_DB as for the server)
# OUT: cases.json (what was asked), tile_<n>.rgba, aoi_<n>.json, fia_<n>.json
using ForestExplorer, JSON3, Random
const F = ForestExplorer
out = ARGS[1]; mkpath(out); cases = Any[]
F.APP[] = F.init_app()
for dir in F.raster_source_dirs(), d in sort(readdir(dir; join = true)); isfile(joinpath(d, "source.json")) && F._add_source!(F.init_raster_source(d), d); end
srcs = vcat("treemap2022", sort(collect(keys(F.APPS)))); tiles = [(6, 17, 26), (8, 69, 105), (9, 138, 209), (10, 276, 421), (11, 551, 829), (12, 1104, 1690), (13, 2223, 3384), (14, 4430, 6703), (15, 8846, 13490), (9, 141, 218)]
# the tile of a raster with every pixel placed exactly (GDAL's own short cut, up to an eighth of a pixel, is switched off: -et 0)
function exact(ctx, z, x, y, T, nodata)
    b = F.Raster.tile_bounds_3857(z, x, y); opts = ["-of", "MEM", "-t_srs", "EPSG:3857", "-te", string.(b)..., "-ts", "256", "256", "-r", "near", "-dstnodata", string(nodata), "-et", "0"]
    F.Raster.AG.read(ctx.path) do src; F.Raster.AG.gdalwarp([src], opts) do dst; T.(permutedims(F.Raster.AG.read(F.Raster.AG.getband(dst, 1)), (2, 1))); end; end
end
raw(img) = reinterpret(UInt8, vec(permutedims(img, (2, 1))))
function keep_tile(what, src, z, x, y, img); n = length(cases) + 1; write(joinpath(out, "tile_$n.rgba"), raw(img)); push!(cases, (; n, kind = "tile", what, source = src, z, x, y)); end
for src in srcs, (k, (z, x, y)) in enumerate(tiles)
    F.with_source(src) do
        app = F._app(); ids = exact(app.rasterctx, z, x, y, UInt32, F.Raster.NODATA); names = app.units === nothing ? sort(collect(keys(F.ATTRS))) : sort([k for (k, v) in F.ATTRS if uppercase(String(v.field)) in app.units.attr_names]); attr = names[(k - 1) % length(names) + 1]; s = F.ATTRS[attr]
        keep_tile(attr, src, z, x, y, F.Color.colorize(ids, F.attr_valfn(app, attr), s.cmap, s.lo, s.hi))
        app.land === nothing && return
        keep_tile("bare", src, z, x, y, F._land_image(exact(app.land, z, x, y, UInt8, 255), "bare")); keep_tile("converted", src, z, x, y, F._reason_image(exact(F._land_reason(app), z, x, y, UInt8, 255)))
    end
end
box(w, s, e, n) = "{\"type\":\"Polygon\",\"coordinates\":[[[$w,$s],[$e,$s],[$e,$n],[$w,$n],[$w,$s]]]}"
areas = ["{\"type\":\"Polygon\",\"coordinates\":[[[-82.41,30.21],[-82.352,30.223],[-82.333,30.262],[-82.371,30.301],[-82.402,30.27],[-82.43,30.262],[-82.41,30.21]]]}", box(-83.52, 32.11, -83.46, 32.15),
         "{\"type\":\"MultiPolygon\",\"coordinates\":[[[[-84.61,31.02],[-84.52,31.03],[-84.56,31.09],[-84.61,31.02]]],[[[-84.45,31.01],[-84.4,31.01],[-84.4,31.05],[-84.45,31.05],[-84.45,31.01]],[[-84.43,31.02],[-84.42,31.02],[-84.42,31.03],[-84.43,31.03],[-84.43,31.02]]]]}",
         box(-85.2, 30.2, -84.95, 30.42)]
for src in srcs, (i, g) in enumerate(areas)
    r = try; F.with_source(() -> F._aoi_response(F.Aoi.geom_from_geojson(g)), src); catch e; println("area $i lies off $src: ", first(sprint(showerror, e), 80)); continue; end      # (the server refuses an area off a small source's raster)
    n = length(cases) + 1; write(joinpath(out, "aoi_$n.json"), JSON3.write(r)); push!(cases, (; n, kind = "aoi", source = src, area = i, geometry = JSON3.read(g)))
end
rng = MersenneTwister(7)
for src in srcs[2:end], _ in 1:60
    lon = round(-85 + 4 * rand(rng); digits = 5); lat = round(28 + 6.5 * rand(rng); digits = 5); push!(cases, (; n = length(cases) + 1, kind = "landat", source = src, lon, lat, answer = F._land_at(F.APPS[src], lon, lat)))
end
T = F.FiaTrajectories; ask(kind, body, f) = (n = length(cases) + 1; r = f(); write(joinpath(out, "fia_$n.json"), JSON3.write(r)); push!(cases, (; n, kind, body)); r)
for src in T.SOURCES
    ask("options", (; source = src), () -> T.options(src)); dict(b) = JSON3.read(JSON3.write(b)); s = T.summary(src)
    for b in [(; source = src, west = -90.0, south = 24.0, east = -75.0, north = 40.0), (; source = src, west = -84.0, south = 31.5, east = -83.0, north = 32.5), (; source = src, west = -86.0, south = 30.0, east = -80.0, north = 35.0, species = [s.sp_names[end ÷ 2], "PITA"], own = [40], swhw = s.sh_opts[1]),
              (; source = src, west = -86.0, south = 30.0, east = -80.0, north = 35.0, land_use = s.lu_opts[1:1], fate = s.tf_opts[end:end], cycle = string(s.cy_opts[end]), eco_field = "epa_l4", eco_val = s.epa_l4[argmax(s.n_trees)])]
        ask("points", b, () -> T.points(dict(b)))
    end
    ok = findall(<=(300), s.n_trees)
    for (j, i) in enumerate(ok[randperm(rng, length(ok))[1:40]])
        o = (; x = ["age_calc", "dia", "age_stdage", "age_calc"][j % 4 + 1], y = ["drybio_g", "ht", "dia"][j % 3 + 1], color_by = T.COLOR_BY[j % 9 + 1], repr = ["all", "all", "all", "first", "last"][j % 5 + 1], derivative = j % 7 == 0, logx = j % 6 == 0, logy = j % 4 == 0, fit = j % 2 == 0, imputed = j % 3 != 0)
        fl = j % 4 == 1 ? (; species = s.species[i][1:1]) : j % 4 == 2 ? (; own = [40], cycle = string(s.cy_opts[end])) : (;); b = (; source = src, plot = s.key[i], filters = fl, options = o); ask("trajectories", b, () -> T.trajectories(dict(b)))
    end
end
write(joinpath(out, "cases.json"), JSON3.write(cases)); println(length(cases), " cases")
