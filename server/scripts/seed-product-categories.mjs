// Bases efímeras creadas con `db push` no ejecutan migraciones: se aplican aquí los
// INSERT de 0023_product_categories para que el catálogo de categorías tenga la misma
// fuente de verdad que una instalación migrada.
import { readFileSync } from 'node:fs';
import { PrismaClient } from '@prisma/client';

const sql = readFileSync(new URL('../prisma/migrations/0023_product_categories/migration.sql', import.meta.url), 'utf8');
const start = sql.indexOf('-- Categorías actuales');
const end = sql.indexOf('COMMIT TRAN;');
if (start < 0 || end < start) throw new Error('No se encontró el bloque de categorías en la migración 0023.');
const statements = sql.slice(start, end).split(/;\s*\n/).map((s) => s.trim()).filter((s) => /^(--[^\n]*\n\s*)*INSERT/i.test(s));

export async function seedProductCategories(datasourceUrl) {
  const prisma = new PrismaClient({ datasourceUrl });
  try {
    for (const statement of statements) await prisma.$executeRawUnsafe(statement);
  } finally {
    await prisma.$disconnect();
  }
}
