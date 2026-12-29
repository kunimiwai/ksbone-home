export const USER_ROLES = [
  'CUSTOMER',
  'FISIOTERAPIS',
  'ADMIN',
  'FAT',
  'MANAGEMENT',
  'SUPERADMIN',
] as const;

export type UserRole = (typeof USER_ROLES)[number];

export const MOBILE_ROLES: readonly UserRole[] = ['CUSTOMER', 'FISIOTERAPIS'];
export const BACKOFFICE_ROLES: readonly UserRole[] = [
  'ADMIN',
  'FAT',
  'MANAGEMENT',
  'SUPERADMIN',
];
