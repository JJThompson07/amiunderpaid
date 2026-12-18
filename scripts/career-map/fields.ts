/**
 * The two fields the career map test builds (feature doc, "Before 2c: career map test"), as SOC
 * 2020 unit groups. Codes and titles checked against the coding index's framework sheet.
 */
export type Field = {
  key: string;
  name: string;
  socs: string[];
};

export const FIELDS: Field[] = [
  {
    key: 'software',
    name: 'Software',
    socs: [
      '3131', // IT technicians
      '3132', // IT user support technicians
      '3133', // Database administrators and web content technicians
      '2133', // IT business analysts, architects and systems designers
      '2134', // Programmers and software development professionals
      '2135', // Cyber security professionals
      '2136', // IT quality and testing professionals
      '2137', // IT network professionals
      '2139', // Information technology professionals n.e.c.
      '2141', // Web design professionals
      '2131', // IT project managers
      '2132', // IT managers
      '1137' // Information technology directors
    ]
  },
  {
    key: 'warehouse',
    name: 'Warehouse and logistics',
    socs: [
      '9252', // Warehouse operatives
      '9253', // Delivery operatives
      '9259', // Elementary storage occupations n.e.c.
      '9251', // Elementary storage supervisors
      '8222', // Fork-lift truck drivers
      '8214', // Delivery drivers and couriers
      '8211', // Heavy and large goods vehicle drivers
      '4133', // Stock control clerks and assistants
      '4134', // Transport and distribution clerks and assistants
      '1241', // Managers in transport and distribution
      '1242', // Managers in storage and warehousing
      '1243', // Managers in logistics
      '1140' // Directors in logistics, warehousing and transport
    ]
  }
];
