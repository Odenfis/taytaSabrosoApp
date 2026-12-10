// Crea una BD efímera: nunca ejecuta seeds ni db push sobre DATABASE_URL original.
import 'dotenv/config';
import { PrismaClient } from '@prisma/client';
import { seedProductCategories } from './seed-product-categories.mjs';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
const source = process.env.DATABASE_URL;
if (!source?.startsWith('sqlserver://') || !/;database=[^;]+/i.test(source)) throw new Error('Se requiere una conexión SQL Server con database explícita.');
const database = 'tayta_products_test_' + randomUUID().replaceAll('-', '');
const connection = source.replace(/;database=[^;]+/i, ';database=' + database);
const admin = new PrismaClient({ datasourceUrl: source.replace(/;database=[^;]+/i, ';database=master') });
let created = false;
const env = { ...process.env, DATABASE_URL: connection, PRODUCT_TEST_DATABASE: database, NODE_ENV: 'test', JWT_SECRET: 'isolated-product-test-secret', CORS_ORIGIN: 'http://localhost:4310' };
function run(args) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, args, { env, stdio: 'inherit' });
    child.on('error', reject);
    child.on('exit', (code) => code === 0 ? resolve() : reject(new Error('Prueba SQL falló: ' + code)));
  });
}
try {
  await admin.$executeRawUnsafe('CREATE DATABASE [' + database + ']');
  created = true;
  console.log('Base aislada creada: ' + database);
  await run(['node_modules/prisma/build/index.js', 'db', 'push', '--skip-generate']);
  await seedProductCategories(connection);
  await run(['--import', 'tsx', 'tests/products.sql.ts', ...(process.argv.includes('--browser') ? ['--browser'] : [])]);
} finally {
  if (created) {
    await admin.$executeRawUnsafe('ALTER DATABASE [' + database + '] SET SINGLE_USER WITH ROLLBACK IMMEDIATE');
    await admin.$executeRawUnsafe('DROP DATABASE [' + database + ']');
    console.log('Base de prueba eliminada.');
  }
  await admin.$disconnect();
}
