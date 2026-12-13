export type ConverterCategoryId =
  | 'currency'
  | 'length'
  | 'weight'
  | 'temperature'
  | 'storage'
  | 'area'
  | 'time';

export interface ConverterUnit {
  id: string;
  symbol: string;
  name: string;
  /** Factor to convert 1 unit -> base unit (unused for temperature) */
  toBase: number;
}

export interface ConverterCategory {
  id: ConverterCategoryId;
  name: string;
  subtitle: string;
  defaultFrom: string;
  defaultTo: string;
  units: ConverterUnit[];
}

export const CONVERTER_CATEGORIES: ConverterCategory[] = [
  {
    id: 'currency',
    name: '汇率换算',
    subtitle: '常用货币离线基准汇率',
    defaultFrom: 'USD',
    defaultTo: 'CNY',
    // Base = 1 CNY
    units: [
      { id: 'CNY', symbol: '¥', name: '人民币 (CNY)', toBase: 1 },
      { id: 'USD', symbol: '$', name: '美元 (USD)', toBase: 7.24 },
      { id: 'EUR', symbol: '€', name: '欧元 (EUR)', toBase: 7.82 },
      { id: 'GBP', symbol: '£', name: '英镑 (GBP)', toBase: 9.18 },
      { id: 'JPY', symbol: '¥', name: '日元 (JPY)', toBase: 0.0472 },
      { id: 'HKD', symbol: 'HK$', name: '港币 (HKD)', toBase: 0.928 },
      { id: 'KRW', symbol: '₩', name: '韩元 (KRW)', toBase: 0.0052 },
      { id: 'SGD', symbol: 'S$', name: '新加坡元 (SGD)', toBase: 5.38 },
    ],
  },
  {
    id: 'length',
    name: '长度距离',
    subtitle: '公制与英制长度互转',
    defaultFrom: 'km',
    defaultTo: 'mi',
    // Base = 1 meter
    units: [
      { id: 'mm', symbol: 'mm', name: '毫米', toBase: 0.001 },
      { id: 'cm', symbol: 'cm', name: '厘米', toBase: 0.01 },
      { id: 'm', symbol: 'm', name: '米', toBase: 1 },
      { id: 'km', symbol: 'km', name: '千米', toBase: 1000 },
      { id: 'in', symbol: 'in', name: '英寸', toBase: 0.0254 },
      { id: 'ft', symbol: 'ft', name: '英尺', toBase: 0.3048 },
      { id: 'yd', symbol: 'yd', name: '码', toBase: 0.9144 },
      { id: 'mi', symbol: 'mi', name: '英里', toBase: 1609.344 },
    ],
  },
  {
    id: 'weight',
    name: '质量重量',
    subtitle: '克、千克、斤、磅互转',
    defaultFrom: 'kg',
    defaultTo: 'lb',
    // Base = 1 kg
    units: [
      { id: 'mg', symbol: 'mg', name: '毫克', toBase: 0.000001 },
      { id: 'g', symbol: 'g', name: '克', toBase: 0.001 },
      { id: 'jin', symbol: '斤', name: '市斤', toBase: 0.5 },
      { id: 'kg', symbol: 'kg', name: '千克', toBase: 1 },
      { id: 't', symbol: 't', name: '吨', toBase: 1000 },
      { id: 'oz', symbol: 'oz', name: '盎司', toBase: 0.0283495 },
      { id: 'lb', symbol: 'lb', name: '磅', toBase: 0.45359237 },
    ],
  },
  {
    id: 'temperature',
    name: '温度换算',
    subtitle: '摄氏、华氏与开尔文',
    defaultFrom: 'C',
    defaultTo: 'F',
    units: [
      { id: 'C', symbol: '°C', name: '摄氏度', toBase: 1 },
      { id: 'F', symbol: '°F', name: '华氏度', toBase: 1 },
      { id: 'K', symbol: 'K', name: '开尔文', toBase: 1 },
    ],
  },
  {
    id: 'storage',
    name: '数据存储',
    subtitle: '二进制 1024 进制容量',
    defaultFrom: 'GB',
    defaultTo: 'MB',
    // Base = 1 Byte
    units: [
      { id: 'B', symbol: 'B', name: '字节 (B)', toBase: 1 },
      { id: 'KB', symbol: 'KB', name: '千字节 (KB)', toBase: 1024 },
      { id: 'MB', symbol: 'MB', name: '兆字节 (MB)', toBase: 1024 ** 2 },
      { id: 'GB', symbol: 'GB', name: '吉字节 (GB)', toBase: 1024 ** 3 },
      { id: 'TB', symbol: 'TB', name: '太字节 (TB)', toBase: 1024 ** 4 },
      { id: 'PB', symbol: 'PB', name: '拍字节 (PB)', toBase: 1024 ** 5 },
    ],
  },
  {
    id: 'area',
    name: '面积换算',
    subtitle: '平米、公顷、亩、平方英尺',
    defaultFrom: 'm2',
    defaultTo: 'ft2',
    // Base = 1 m²
    units: [
      { id: 'cm2', symbol: 'cm²', name: '平方厘米', toBase: 0.0001 },
      { id: 'm2', symbol: 'm²', name: '平方米', toBase: 1 },
      { id: 'mu', symbol: '亩', name: '市亩', toBase: 666.666667 },
      { id: 'ha', symbol: 'ha', name: '公顷', toBase: 10000 },
      { id: 'km2', symbol: 'km²', name: '平方公里', toBase: 1000000 },
      { id: 'ft2', symbol: 'ft²', name: '平方英尺', toBase: 0.092903 },
    ],
  },
  {
    id: 'time',
    name: '时间换算',
    subtitle: '毫秒、秒、分、时、天、周',
    defaultFrom: 'h',
    defaultTo: 'min',
    // Base = 1 second
    units: [
      { id: 'ms', symbol: 'ms', name: '毫秒', toBase: 0.001 },
      { id: 's', symbol: 's', name: '秒', toBase: 1 },
      { id: 'min', symbol: 'min', name: '分钟', toBase: 60 },
      { id: 'h', symbol: 'h', name: '小时', toBase: 3600 },
      { id: 'd', symbol: '天', name: '天', toBase: 86400 },
      { id: 'w', symbol: '周', name: '周', toBase: 604800 },
    ],
  },
];

export function convertValue(
  categoryId: ConverterCategoryId,
  value: number,
  fromId: string,
  toId: string
): number {
  if (!Number.isFinite(value)) return 0;
  if (fromId === toId) return value;

  if (categoryId === 'temperature') {
    let celsius = value;
    if (fromId === 'F') celsius = ((value - 32) * 5) / 9;
    else if (fromId === 'K') celsius = value - 273.15;

    if (toId === 'C') return celsius;
    if (toId === 'F') return (celsius * 9) / 5 + 32;
    return celsius + 273.15;
  }

  const cat = CONVERTER_CATEGORIES.find((c) => c.id === categoryId);
  if (!cat) return value;
  const fromUnit = cat.units.find((u) => u.id === fromId);
  const toUnit = cat.units.find((u) => u.id === toId);
  if (!fromUnit || !toUnit) return value;
  return (value * fromUnit.toBase) / toUnit.toBase;
}

export function formatConverted(n: number): string {
  if (!Number.isFinite(n)) return '0';
  if (n === 0) return '0';
  const abs = Math.abs(n);
  if (abs >= 1e9 || (abs > 0 && abs < 1e-4)) {
    return n.toExponential(4);
  }
  const fixed = abs >= 100 ? n.toFixed(2) : abs >= 1 ? n.toFixed(4) : n.toFixed(6);
  return fixed.replace(/\.?0+$/, '');
}
