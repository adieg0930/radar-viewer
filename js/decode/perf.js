// Every item of the radar's performance/maintenance message (Level II type 3),
// grouped the way the RPG's Performance Data window groups them. Names, places
// and code meanings are from table V of ICD 2620002. A place is a "halfword"
// counted from 1, as the ICD counts them.

// Code meanings, and which code is the healthy one (null where neither is).
const set = (names, good = 0) => ({ names, good });
const OK = set(['OK', 'Fail']);
const OKAY = set(['Fail', 'OK'], 1); // the items that count the other way
const NORMAL = (bad) => set(['Normal', bad]);
const LIMIT = set(['OK', 'In Limit']);
const OIL = set(['OK', 'Oil Level Low']);
const ENGAGE = set(['Operational', 'Engaged']);

const code = (hw, label, spec = OK) => ({ hw, label, type: 'code', spec });
const real = (hw, label, unit = '', digits = 2) => ({ hw, label, type: 'real', unit, digits });
const temp = (hw, label) => ({ hw, label, type: 'temp' });
const count = (hw, label, unit = '') => ({ hw, label, type: 'uint', unit });
const word = (hw, label, unit = '') => ({ hw, label, type: 'word', unit });
const csu = (hw, label, unit) => count(hw, `CSU ${label}`, unit);
const bits = (from, label, spec) => Array.from({ length: 8 }, (_, i) => code(from + i, `${label} Test Bit ${i}`, spec));

export const TABS = [
  ['comms', 'Communications', [
    ['Link', [
      code(2, 'Loop Back Test Status', set(['Pass', 'Fail', 'Timeout', 'Not Tested'])),
      code(12, 'Route to RPG', set(['Normal', 'Backup in Use', 'Backup Down Failure', 'Backup Commanded Down', 'Backup Not Installed'], [0, 4])), // most sites have no backup
      code(53, 'IPC Status', set(['OK', 'Fail', 'N/A'])),
      code(54, 'Commanded Channel Control', set(['N/A', 'Channel 1', 'Channel 2'], null)),
    ]],
    ['Router', [
      count(3, 'T1 Output Frames', 'octets'), count(5, 'T1 Input Frames', 'octets'),
      count(7, 'Router Memory Used', 'bytes'), count(9, 'Router Memory Free', 'bytes'),
      word(11, 'Router Memory Utilization', '%'),
    ]],
    ['CSU', [
      csu(13, 'Loss of Signal'), csu(15, 'Loss of Frames'), csu(17, 'Yellow Alarms'), csu(19, 'Blue Alarms'),
      csu(21, '24hr Errored Seconds', 's'), csu(23, '24hr Severely Errored Seconds', 's'),
      csu(25, '24hr Severely Errored Framing Seconds', 's'), csu(27, '24hr Unavailable Seconds', 's'),
      csu(29, '24hr Controlled Slip Seconds', 's'), csu(31, '24hr Path Coding Violations'),
      csu(33, '24hr Line Errored Seconds', 's'), csu(35, '24hr Bursty Errored Seconds', 's'),
      csu(37, '24hr Degraded Minutes', 'min'),
    ]],
    ['LAN Switch, IFDR and GPS', [
      real(41, 'LAN Switch CPU Utilization', '%', 0), word(43, 'LAN Switch Memory Utilization', '%'),
      word(45, 'IFDR Chassis Temperature', '°C', null), word(46, 'IFDR FPGA Temperature', '°C'),
      count(49, 'GPS Satellites'),
    ]],
  ]],
  ['ame', 'AME', [
    ['State', [
      code(58, 'Polarization', set(['H Only', 'H + V', 'V Only'], null)),
      code(68, 'AME State', set(['Start', 'Running', 'Flash', 'Error'], 1)),
      code(85, 'AME Mode', set(['Ready', 'Maintenance'])),
      code(86, 'AME Peltier Mode', set(['Cool', 'Heat'], null)),
      code(66, 'AME Peltier Status', set(['Off', 'On'], null)),
      word(65, 'AME Peltier Pulse Width Modulation', '%'),
      code(67, 'AME A/D Converter Status'),
    ]],
    ['Temperatures', [
      temp(59, 'AME Internal Temperature'), temp(61, 'AME Receiver Module Temperature'), temp(63, 'AME BITE/CAL Module Temperature'),
    ]],
    ['Voltages and Currents', [
      real(69, '+3.3V PS Voltage', 'V'), real(71, '+5V PS Voltage', 'V'), real(73, '+6.5V PS Voltage', 'V'),
      real(75, '+15V PS Voltage', 'V'), real(77, '+48V PS Voltage', 'V'), real(79, 'STALO Power', 'V'),
      real(81, 'Peltier Current', 'A'), real(83, 'ADC Calibration Reference Voltage', 'V'),
      real(87, 'Peltier Inside Fan Current', 'A'), real(89, 'Peltier Outside Fan Current', 'A'),
      real(91, 'Horizontal TR Limiter Voltage', 'V'), real(93, 'Vertical TR Limiter Voltage', 'V'),
      real(95, 'ADC Calibration Offset Voltage', 'mV'), real(97, 'ADC Calibration Gain Correction', '', 4),
    ]],
  ]],
  ['rcp', 'RCP/SPIP', [
    ['Power Button Status', [
      code(99, 'RCP Status', set(['RCP OK', 'Not OK'])),
      { hw: 100, label: 'RCP String', type: 'text', length: 16 },
      { hw: 108, label: 'SPIP Power Buttons', type: 'buttons' },
    ]],
    ['SPIP Power Supplies', [
      real(275, 'SPIP +15V PS', 'V'), real(277, 'SPIP -15V PS', 'V'),
      real(281, 'SPIP +5V PS', 'V'), code(279, 'SPIP +28V PS', OKAY),
    ]],
  ]],
  ['transmitter', 'Transmitter', [
    ['Summary', [
      code(203, 'Transmitter Summary Status', set(['Ready', 'Alarm', 'Maintenance', 'Recycle', 'Preheat'])),
      code(147, 'Transmitter Available', set(['Yes', 'No'])), code(182, 'High Voltage (HV) Status', set(['On', 'Off'])),
      code(183, 'Transmitter Recycling Summary', NORMAL('Recycling')), code(184, 'Transmitter Inoperable', set(['OK', 'INOP'])),
      code(146, 'Klystron Warmup', NORMAL('Preheat')), code(150, 'Maintenance Mode', set(['No', 'Yes'])),
      code(151, 'Maintenance Required', set(['No', 'Required'])), code(202, 'XMTR/SPIP Interface', OKAY),
    ]],
    ['Power', [
      real(209, 'XMTR Peak Power', 'kW', 1), real(207, 'Horizontal XMTR Peak Power', 'kW', 1), real(211, 'Vertical XMTR Peak Power', 'kW', 1),
      real(213, 'XMTR RF Avg Power', 'W', 1), real(205, 'Transmitter RF Power (Sensor)', 'mW'),
      real(221, 'Transmit Imbalance', 'dB'), real(219, 'Receiver Bias (Measurement)', 'dB'),
      real(223, 'XMTR Power Meter Zero', 'V'), count(217, 'XMTR Recycle Count'),
    ]],
    ['Power Supplies', [
      code(137, '+5 VDC PS'), code(138, '+15 VDC PS'), code(139, '+28 VDC PS'), code(140, '-15 VDC PS'), code(141, '+45 VDC PS'),
      code(142, 'Filament PS Voltage'), code(143, 'Vacuum Pump PS Voltage'), code(144, 'Focus Coil PS Voltage'),
      code(145, 'Filament PS', set(['On', 'Off'])), code(181, 'Transmitter Battery Charging', set(['Yes', 'No'])),
      code(156, 'Main Power Voltage', set(['OK', 'Over'])), code(157, 'Charging System Fail'),
    ]],
    ['Modulator and Waveguide', [
      code(148, 'WG Switch Position', set(['Antenna', 'Dummy Load'])), code(149, 'WG/PFN Transfer Interlock', set(['OK', 'Open'])),
      code(152, 'PFN Switch Position', set(['Short Pulse', 'Long Pulse'], null)),
      code(153, 'Modulator Overload'), code(154, 'Modulator Inv Current'), code(155, 'Modulator Switch Fail'),
      code(158, 'Inverse Diode Current'), code(159, 'Trigger Amplifier'), code(160, 'Circulator Temperature'),
      code(161, 'Spectrum Filter Pressure'), code(162, 'WG ARC/VSWR'), code(171, 'Modulator Switch Maintenance', set(['OK', 'Required'])),
      code(172, 'Post Charge Regulator', set(['OK', 'Maintenance'])), code(173, 'WG Pressure/Humidity Maintenance'),
    ]],
    ['Klystron and Cabinet', [
      code(166, 'Klystron Current'), code(167, 'Klystron Filament Current'), code(168, 'Klystron Vacion Current'),
      code(169, 'Klystron Air Temperature'), code(170, 'Klystron Airflow'), code(163, 'Cabinet Interlock', set(['OK', 'Open'])),
      code(164, 'Cabinet Air Temperature'), code(165, 'Cabinet Airflow'), code(174, 'Transmitter Overvoltage', set(['OK', 'Over'])),
      code(175, 'Transmitter Overcurrent', set(['OK', 'Over'])), code(176, 'Focus Coil Current'), code(177, 'Focus Coil Airflow'),
      code(178, 'Oil Temperature'), code(179, 'PRF Limit'), code(180, 'Transmitter Oil Level'),
      code(185, 'Transmitter Air Filter', set(['Dirty', 'OK'], 1)),
    ]],
    ['Test Bits', [...bits(186, 'Zero', OK), ...bits(194, 'One', OKAY)]],
  ]],
  ['tower', 'Tower/Utilities', [
    ['Power', [
      code(235, 'Power Source', set(['Utility Power', 'Generator Power'])),
      code(253, 'Utility Voltage/Frequency', set(['Not available', 'Available'], 1)),
      code(236, 'Transitional Power Source (TPS)', set(['OK', 'Off'])),
      word(283, 'Generator Fuel Level', '%'),
      code(237, 'Generator Auto/Run/Off Switch', set(['Manual', 'Auto'], 1)),
      code(233, 'Generator Engine', OKAY), code(232, 'Generator Battery Voltage', set(['Low', 'OK'], 1)),
      code(234, 'Generator Volt/Frequency', set(['Not available', 'Available'], null)),
      code(231, 'Generator Maintenance Required', set(['Yes', 'No'], 1)),
      real(111, 'Master Power Administrator Load', 'A'), real(113, 'Expansion Power Administrator Load', 'A'),
    ]],
    ['Tower and AC', [
      code(238, 'Aircraft Hazard Lighting', OKAY),
      code(229, 'AC Unit #1 Compressor', set(['OK', 'Shutoff'])), code(230, 'AC Unit #2 Compressor', set(['OK', 'Shutoff'])),
    ]],
  ]],
  ['shelter', 'Equipment Shelter', [
    ['Fire and Security', [
      code(250, 'Equipment Shelter Fire Detection'), code(251, 'Equipment Shelter Fire/Smoke', set(['OK', 'Fire'])),
      code(252, 'Generator Shelter Fire/Smoke', set(['Fire', 'OK'], 1)), code(254, 'Site Security Alarm', set(['Alarm', 'OK'], 1)),
      code(255, 'Security Equipment', OKAY), code(256, 'Security System', set(['Disabled', 'OK'], 1)),
    ]],
    ['Radome and Filters', [
      code(257, 'Receiver Connected to Antenna', set(['Connected', 'Not Connected', 'N/A'])),
      code(258, 'Radome Hatch', set(['Open', 'Closed'], 1)),
      code(259, 'AC Unit #1 Filter', set(['Dirty', 'OK'], 1)), code(260, 'AC Unit #2 Filter', set(['Dirty', 'OK'], 1)),
    ]],
    ['Temperatures', [
      temp(261, 'Equipment Shelter Temperature'), temp(263, 'Outside Ambient Temperature'),
      temp(265, 'Transmitter Leaving Air Temp'), temp(267, 'AC Unit #1 Discharge Air Temp'),
      temp(273, 'AC Unit #2 Discharge Air Temp'), temp(269, 'Generator Shelter Temperature'), temp(271, 'Radome Air Temperature'),
    ]],
  ]],
  ['pedestal', 'Antenna/Pedestal', [
    ['Pedestal', [
      code(327, 'Servo', set(['On', 'Off'])), code(328, 'Pedestal Interlock Switch', set(['Operational', 'Safe'])),
      code(301, '+150V Overvoltage', set(['OK', 'Overvoltage'])), code(302, '+150V Undervoltage', set(['OK', 'Undervoltage'])),
    ]],
    ['Elevation', [
      code(303, 'Servo Amp Inhibit', NORMAL('Inhibit')), code(304, 'Servo Amp Short Circuit', NORMAL('Short Circuit')),
      code(305, 'Servo Amp Overtemp', NORMAL('Overtemp')), code(306, 'Motor Overtemp', set(['OK', 'Overtemp'])),
      code(307, 'Stow Pin', ENGAGE), code(308, 'Housing 5V PS'), code(300, '+ Dead Limit', LIMIT), code(309, '- Dead Limit', LIMIT),
      code(310, '+ Normal Limit', LIMIT), code(311, '- Normal Limit', LIMIT), code(312, 'Encoder Light'),
      code(313, 'Gearbox Oil', OIL), code(314, 'Handwheel', ENGAGE), code(315, 'Amp PS'),
    ]],
    ['Azimuth', [
      code(316, 'Servo Amp Inhibit', set(['OK', 'Inhibit'])), code(317, 'Servo Amp Short Circuit', set(['OK', 'Short Circuit'])),
      code(318, 'Servo Amp Overtemp', set(['OK', 'Overtemp'])), code(319, 'Motor Overtemp', set(['OK', 'Overtemp'])),
      code(320, 'Stow Pin', ENGAGE), code(321, 'Housing 5V PS'), code(322, 'Encoder Light'),
      code(323, 'Gearbox Oil', OIL), code(324, 'Bull Gear Oil', OIL), code(325, 'Handwheel', ENGAGE), code(326, 'Servo Amp PS'),
    ]],
  ]],
  ['rf', 'RF Gen/Receiver', [
    ['RF Generator', [
      code(341, 'COHO/Clock'), code(342, 'Frequency Select Oscillator'), code(343, 'RF/STALO'), code(344, 'Phase Shifted COHO'),
    ]],
    ['Receiver Power Supplies', [
      code(345, '+9V Receiver PS'), code(346, '+5V Receiver PS'), code(347, '±18V Receiver PS'),
      code(348, '-9V Receiver PS'), code(349, '+5V Single Channel RDAIU PS'),
    ]],
    ['Noise', [
      real(351, 'Horizontal Short Pulse Noise', 'dBm'), real(353, 'Horizontal Long Pulse Noise', 'dBm'),
      real(355, 'Horizontal Noise Temperature', 'K', 1), real(359, 'Vertical Long Pulse Noise', 'dBm'),
      real(361, 'Vertical Noise Temperature', 'K', 1),
    ]],
  ]],
  ['calibration', 'Calibration', [
    ['Horizontal', [
      real(363, 'Linearity', '', 4), real(365, 'Dynamic Range', 'dB'), real(367, 'Delta dBZ0', 'dB'),
      real(375, 'Short Pulse dBZ0', 'dBZ'), real(377, 'Long Pulse dBZ0', 'dBZ'), real(383, 'I0', 'dBm'), real(397, 'Power Sense', 'dBm'),
    ]],
    ['Vertical', [
      real(425, 'Linearity', '', 4), real(387, 'Dynamic Range', 'dB'), real(369, 'Delta dBZ0', 'dB'),
      real(389, 'Short Pulse dBZ0', 'dBZ'), real(391, 'Long Pulse dBZ0', 'dBZ'), real(385, 'I0', 'dBm'), real(399, 'Power Sense', 'dBm'),
    ]],
    ['System', [
      real(401, 'ZDR Bias', 'dB'), real(371, 'KD Peak Measured', 'dBm'),
      code(379, 'Velocity (Processed)', set(['Good', 'Fail'])), code(380, 'Width (Processed)', set(['Good', 'Fail'])),
      code(381, 'Velocity (RF Gen)', set(['Good', 'Fail'])), code(382, 'Width (RF Gen)', set(['Good', 'Fail'])),
    ]],
    ['Clutter Suppression', [
      real(409, 'Delta', 'dB'), real(411, 'Unfiltered Power', 'dBZ'), real(413, 'Filtered Power', 'dBZ'),
    ]],
  ]],
  ['files', 'File Status', [
    ['Read', [
      code(431, 'State File'), code(433, 'Bypass Map File'), code(437, 'Current Adaptation File'),
      code(439, 'Censor Zone File'), code(441, 'Remote VCP File'), code(443, 'Baseline Adaptation File'),
      code(445, 'Clutter Filter Map File'), { hw: 444, label: 'PRF Sets', type: 'prfs' },
    ]],
    ['Write', [
      code(432, 'State File'), code(434, 'Bypass Map File'), code(438, 'Current Adaptation File'),
      code(440, 'Censor Zone File'), code(442, 'Remote VCP File'), code(446, 'Clutter Filter Map File'),
    ]],
    ['Disk', [code(447, 'General Disk I/O Error')]],
  ]],
  ['devices', 'Device Status', [
    ['Communications', [
      code(461, 'SPIP Comm Status'), code(462, 'HCI Comm Status'), code(464, 'Signal Processor Command Status'),
      code(465, 'AME Communication Status'), code(466, 'RMS Link Status', set(['Connected', 'Not Connected'], null)),
      code(467, 'RPG Link Status', set(['Connected', 'Not Connected'])), code(468, 'Interpanel Link Status', set(['OK', 'Fail', 'N/A'])),
    ]],
    ['Performance Check', [
      { hw: 469, label: 'Next Performance Check', type: 'time' },
      word(480, 'Performance Data Message Version'),
    ]],
  ]],
];

export const ITEMS = TABS.flatMap(([, , groups]) => groups.flatMap(([, items]) => items));

/** Each item's number (or text) as the radar sent it, keyed by halfword. */
export function readItems(dv) {
  const got = {};
  for (const item of ITEMS) {
    const o = (item.hw - 1) * 2;
    if (item.type === 'real' || item.type === 'temp') got[item.hw] = dv.getFloat32(o);
    else if (item.type === 'uint' || item.type === 'time') got[item.hw] = dv.getUint32(o);
    else if (item.type === 'text') {
      let s = '';
      for (let i = 0; i < item.length; i++) { const c = dv.getUint8(o + i); if (c >= 32 && c < 127) s += String.fromCharCode(c); }
      got[item.hw] = s.trim();
    } else got[item.hw] = dv.getUint16(o);
  }
  return got;
}
