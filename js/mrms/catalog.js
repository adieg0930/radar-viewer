// Every MRMS and FLASH product NOAA publishes in s3://noaa-mrms-pds (243 folders: 144 single-level products and
// three mosaics at 33 heights). Units and "no data" codes follow NOAA's UserTable_MRMS_v12.2.csv
// (github.com/NOAA-National-Severe-Storms-Laboratory/mrms-support).

/** Heights (km MSL) of the three 3-D mosaics. */
export const HEIGHTS = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, 2.25, 2.5, 2.75, 3, 3.5, 4, 4.5, 5, 5.5, 6, 6.5, 7, 7.5, 8, 8.5, 9,
  10, 11, 12, 13, 14, 15, 16, 17, 18, 19];
const level = (km) => km.toFixed(2).padStart(5, '0');

// Values at or below the floor are the file's "missing" or "no coverage" codes.
const COUNT = -0.5, DBZ = -98, ALL = -1e9, NONE = -0.0001; // NONE: lightning density codes -1 arrive as -0.001

export const GROUPS = [];
const byId = new Map();
let group = null;
const section = (name) => GROUPS.push(group = { name, products: [] });
/** folder: name in the bucket; every: minutes between files. */
function add(folder, name, short, table, unit, floor = COUNT, every = 2, extra = {}) {
  const p = { id: folder, folder, name, short, table, unit, floor, every, digits: 1, ...extra };
  group.products.push(p);
  byId.set(p.id, p);
}
const dbz = (folder, name, short, every = 2) => add(`${folder}_00.50`, name, short, 'REF', 'dBZ', DBZ, every);
const span = (m) => (m < 60 ? `${m} min` : `${m / 60} hr`);

section('Reflectivity');
dbz('MergedReflectivityQCComposite', 'Composite reflectivity', 'Composite');
dbz('MergedReflectivityQComposite', 'Composite reflectivity (max value)', 'Comp max');
dbz('MergedReflectivityComposite', 'Composite reflectivity, no quality control', 'Comp raw');
dbz('MergedBaseReflectivityQC', 'Base reflectivity', 'Base Z');
dbz('MergedBaseReflectivity', 'Base reflectivity, no quality control', 'Base raw');
dbz('ReflectivityAtLowestAltitude', 'Reflectivity at lowest altitude', 'Lowest Z');
dbz('MergedReflectivityAtLowestAltitude', 'Lowest altitude, no quality control', 'Lowest raw');
add('SeamlessHSR_00.00', 'Hybrid scan reflectivity', 'HSR', 'REF', 'dBZ', DBZ);
dbz('LowLevelCompositeReflectivity', 'Low-level composite (0–4 km)', 'Low comp');
dbz('LayerCompositeReflectivity_Low', 'Layer composite, 0–24 kft', '0–24 kft');
dbz('LayerCompositeReflectivity_High', 'Layer composite, 24–60 kft', '24–60 kft');
dbz('LayerCompositeReflectivity_Super', 'Layer composite, 33–60 kft', '33–60 kft');
dbz('LayerCompositeReflectivity_ANC', 'Layer composite, 2–4.5 km', '2–4.5 km');
dbz('CREF_1HR_MAX', 'Composite reflectivity, 1 hr max', 'Comp 1h max', 60);
dbz('BREF_1HR_MAX', 'Base reflectivity, 1 hr max', 'Base 1h max', 60);
add('MergedReflectivityQC', '3-D reflectivity (pick a height)', '3-D Z', 'REF', 'dBZ', DBZ, 2, { levels: HEIGHTS });

section('Reflectivity at a temperature');
for (const t of [0, -5, -10, -15, -20]) dbz(`Reflectivity_${t}C`, `Reflectivity at ${t} °C`, `Z ${t}°C`);

section('Dual-pol mosaics');
add('MergedZdr', '3-D ZDR (pick a height)', '3-D ZDR', 'ZDR', 'dB', DBZ, 5, { levels: HEIGHTS, digits: 2 });
add('MergedRhoHV', '3-D CC (pick a height)', '3-D CC', 'RHO', '', DBZ, 5, { levels: HEIGHTS, digits: 2 });

section('Hail');
add('MESH_00.50', 'MESH, maximum hail size', 'MESH', 'MMESH', 'in', COUNT, 2, { digits: 2 });
for (const m of [30, 60, 120, 240, 360, 1440]) add(`MESH_Max_${m}min_00.50`, `Hail swath, ${span(m)}`, `Hail ${span(m)}`, 'MMESH', 'in', COUNT, m < 120 ? 2 : 30, { digits: 2 });
add('POSH_00.50', 'Probability of severe hail', 'POSH', 'MPROB', '%', COUNT, 2, { digits: 0 });
add('SHI_00.50', 'Severe hail index', 'SHI', 'MSHI', '', COUNT, 2, { digits: 0 });
for (const z of [50, 60]) {
  add(`H${z}_Above_0C_00.50`, `${z} dBZ top above 0 °C`, `${z}dBZ>0°C`, 'MTHICK', 'kft', DBZ);
  add(`H${z}_Above_-20C_00.50`, `${z} dBZ top above −20 °C`, `${z}dBZ>-20°C`, 'MTHICK', 'kft', DBZ);
}

section('Rotation');
add('MergedAzShear_0-2kmAGL_00.50', 'Azimuthal shear, 0–2 km', 'Shear low', 'ROT', '×10⁻³/s', ALL);
add('MergedAzShear_3-6kmAGL_00.50', 'Azimuthal shear, 3–6 km', 'Shear mid', 'ROT', '×10⁻³/s', ALL);
for (const [ml, layer, tag] of [['', '0–2 km', 'low'], ['ML', '3–6 km', 'mid']]) {
  for (const m of [30, 60, 120, 240, 360, 1440]) add(`RotationTrack${ml}${m}min_00.50`, `Rotation tracks ${layer}, ${span(m)}`, `Tracks ${tag} ${span(m)}`, 'MTRACK', '×10⁻³/s', ALL, m < 120 ? 2 : 30);
}

section('Echo tops and VIL');
for (const z of [18, 30, 50, 60]) add(`EchoTop_${z}_00.50`, `Echo top, ${z} dBZ`, `ET ${z}`, 'MTOP', 'kft', COUNT);
add('LVL3_HREET_00.50', 'Echo top mosaic (Level III)', 'L3 ET', 'EET', 'kft', COUNT, 2, { digits: 0 });
add('VIL_00.50', 'VIL', 'VIL', 'VIL', 'kg/m²');
add('LVL3_HighResVIL_00.50', 'VIL mosaic (Level III)', 'L3 VIL', 'VIL', 'kg/m²');
add('VIL_Density_00.50', 'VIL density', 'VIL dens', 'MVILD', 'g/m³', COUNT, 2, { digits: 2 });
add('VII_00.50', 'Vertically integrated ice', 'VII', 'VIL', 'kg/m²');
for (const m of [120, 1440]) add(`VIL_Max_${m}min_00.50`, `VIL swath, ${span(m)}`, `VIL ${span(m)}`, 'VIL', 'kg/m²', COUNT, 30);
add('HeightCompositeReflectivity_00.50', 'Height of composite reflectivity', 'Comp hgt', 'MHGT', 'kft', COUNT);
add('HeightLowLevelCompositeReflectivity_00.50', 'Height of low-level composite', 'Low comp hgt', 'MHGT', 'kft', COUNT);

section('Lightning');
for (const m of [1, 5, 15, 30]) add(`NLDN_CG_${String(m).padStart(3, '0')}min_AvgDensity_00.00`, `Cloud-to-ground density, ${m} min`, `CG ${m} min`, 'MCG', 'fl/km²/min', NONE, 1, { digits: 3 });
for (const m of [30, 60]) add(`LightningProbabilityNext${m}minGrid_scale_1`, `Lightning probability, next ${m} min`, `Ltg ${m} min`, 'MPROB', '%', COUNT, 2, { digits: 0 });
add('LtgJumpGrid_scale_1', 'Lightning jump', 'Ltg jump', 'MJUMP', '');
add('LtgJumpGrid_Max_005min_scale_1', 'Lightning jump, 5 min max', 'Jump 5 min', 'MJUMP', '');

section('Precipitation rate and type');
add('PrecipRate_00.00', 'Precipitation rate', 'Rate', 'MRATE', 'in/hr', COUNT, 2, { digits: 2 });
add('PrecipFlag_00.00', 'Precipitation type', 'Type', 'MFLAG', '', COUNT, 2, { digits: 0, classes: 'flag' });
add('SyntheticPrecipRateID_00.00', 'Rain rate method ID', 'Rate ID', 'MID', '', COUNT, 2, { digits: 0, classes: 'id' });
add('WarmRainProbability_00.50', 'Warm rain probability', 'Warm rain', 'MPROB', '%', COUNT, 60, { digits: 0 });
add('BrightBandTopHeight_00.00', 'Bright band top (above ground)', 'BB top', 'MHGT', 'kft', COUNT);
add('BrightBandBottomHeight_00.00', 'Bright band bottom (above ground)', 'BB base', 'MHGT', 'kft', COUNT);
add('SeamlessHSRHeight_00.00', 'Hybrid scan height (above ground)', 'HSR hgt', 'MTOP', 'kft', COUNT, 2, { digits: 1 });

const qpe = (folder, name, short, every) => add(`${folder}_00.00`, name, short, 'MQPE', 'in', COUNT, every, { digits: 2 });
const HOURS = [1, 3, 6, 12, 24, 48, 72];
const hh = (h) => `${String(h).padStart(2, '0')}H`;
section('Rainfall, radar only');
qpe('RadarOnly_QPE_15M', 'Radar rainfall, 15 min', 'QPE 15 min', 15);
for (const h of HOURS) qpe(`RadarOnly_QPE_${hh(h)}`, `Radar rainfall, ${h} hr`, `QPE ${h} hr`, h === 1 ? 2 : 60);
qpe('RadarOnly_QPE_Since12Z', 'Radar rainfall since 12Z', 'QPE 12Z', 60);
for (const [pass, late] of [[1, '1 hr'], [2, '2 hr']]) {
  section(`Rainfall with gauges, pass ${pass} (${late} late)`);
  for (const h of HOURS) qpe(`MultiSensor_QPE_${hh(h)}_Pass${pass}`, `Gauge-corrected rainfall, ${h} hr, pass ${pass}`, `MS${pass} ${h} hr`, 60);
}

const flash = (folder, name, short, table, unit, every, floor, digits) => add(`FLASH_${folder}_00.00`, name, short, table, unit, floor, every, { digits });
section('FLASH: rainfall return period');
for (const [k, label] of [['30M', '30 min'], ['01H', '1 hr'], ['03H', '3 hr'], ['06H', '6 hr'], ['12H', '12 hr'], ['24H', '24 hr'], ['MAX', 'maximum']]) {
  flash(`QPE_ARI${k}`, `Return period, ${label}`, `ARI ${label}`, 'MARI', 'yr', 2, -900, 0);
}
section('FLASH: rainfall vs flash flood guidance');
for (const [k, label] of [['01H', '1 hr'], ['03H', '3 hr'], ['06H', '6 hr'], ['MAX', 'maximum']]) {
  flash(`QPE_FFG${k}`, `Percent of guidance, ${label}`, `FFG ${label}`, 'MFFG', '%', 2, -900, 0);
}
for (const [model, label] of [['CREST', 'CREST'], ['SAC', 'SAC-SMA'], ['HP', 'hydrophobic']]) {
  section(`FLASH: ${label} model`);
  flash(`${model}_MAXUNITSTREAMFLOW`, `Unit streamflow (${label})`, `${model} unit Q`, 'MUNITQ', 'm³/s/km²', 10, -9000, 2);
  flash(`${model}_MAXSTREAMFLOW`, `Streamflow (${label})`, `${model} flow`, 'MFLOW', 'm³/s', 10, -9000, 0);
  if (model !== 'HP') flash(`${model}_MAXSOILSAT`, `Soil saturation (${label})`, `${model} soil`, 'MSOIL', '%', 10, -9000, 0);
}

section('Model fields MRMS uses');
add('Model_SurfaceTemp_00.50', 'Surface temperature', 'Sfc T', 'MTEMP', '°C', DBZ, 60);
add('Model_WetBulbTemp_00.50', 'Surface wet bulb', 'Sfc Tw', 'MTEMP', '°C', DBZ, 60);
add('Model_0degC_Height_00.50', 'Freezing level (MSL)', '0°C hgt', 'MHGT', 'kft', COUNT, 60);

section('Quality');
add('RadarQualityIndex_00.00', 'Radar quality index', 'RQI', 'MQI', '', COUNT, 2, { digits: 2 });
for (const h of HOURS) add(`RadarAccumulationQualityIndex_${hh(h)}_00.00`, `Radar accumulation quality, ${h} hr`, `RAQI ${h} hr`, 'MQI', '', COUNT, 60, { digits: 2 });
for (const pass of [1, 2]) {
  for (const h of HOURS) add(`GaugeInflIndex_${hh(h)}_Pass${pass}_00.00`, `Gauge influence, ${h} hr, pass ${pass}`, `GII${pass} ${h} hr`, 'MQI', '', COUNT, 60, { digits: 2 });
}

section('Discontinued in 2023 (archive only)');
add('ANC_ConvectiveLikelihood_00.00', 'Convective likelihood, next hour', 'ANC like', 'MQI', '', ALL, 10, { digits: 2 });
add('ANC_FinalForecast_00.00', 'Reflectivity forecast, 1 hr', 'ANC fcst', 'REF', 'dBZ', ALL, 10);

export const product = (id) => byId.get(id) ?? null;
export const PRODUCTS = [...byId.values()];
/** The bucket folder of a product (at a height, for the 3-D mosaics). */
export const folderOf = (p, km = HEIGHTS[0]) => (p.levels ? `${p.folder}_${level(km)}` : p.folder);
/** NOAA keeps separate grids outside the lower 48. */
export const regionFor = (site) => (/^PA/.test(site) ? 'ALASKA' : /^PH/.test(site) ? 'HAWAII' : /^PG/.test(site) ? 'GUAM' : /^TJ/.test(site) ? 'CARIB' : 'CONUS');
