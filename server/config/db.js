import path from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';
import pg from 'pg';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../prisma/generated/prisma/index.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

dotenv.config({ path: path.resolve(__dirname, '../.env') });

const { Pool } = pg;

const DATABASE_URL = process.env.DATABASE_URL;
const DB_CONNECT_RETRIES = Number(process.env.DB_CONNECT_RETRIES || 5);
const DB_CONNECT_RETRY_DELAY_MS = Number(process.env.DB_CONNECT_RETRY_DELAY_MS || 2000);

let pool = null;
let prisma = null;
let isConnected = false;
let connectPromise = null;

function initClient() {
	if (!DATABASE_URL) {
		return null;
	}

	if (!prisma) {
		pool = new Pool({ connectionString: DATABASE_URL });
		const adapter = new PrismaPg(pool);
		prisma = new PrismaClient({ adapter });
	}

	return prisma;
}

async function connectWithRetry() {
	if (!DATABASE_URL) {
		console.warn('DATABASE_URL not set; skipping PostgreSQL connection.');
		return null;
	}

	const client = initClient();

	for (let attempt = 1; attempt <= DB_CONNECT_RETRIES; attempt++) {
		try {
			await client.$queryRaw`SELECT 1`;
			isConnected = true;
			console.log('PostgreSQL connected via Prisma.');
			return client;
		} catch (error) {
			isConnected = false;
			console.error(
				`PostgreSQL connection failed (attempt ${attempt}/${DB_CONNECT_RETRIES}):`,
				error.message,
			);

			if (attempt === DB_CONNECT_RETRIES) {
				console.error('PostgreSQL remains unreachable after retries.');
				return null;
			}

			await new Promise((resolve) => setTimeout(resolve, DB_CONNECT_RETRY_DELAY_MS * attempt));
		}
	}

	return null;
}

function getConnectPromise() {
	if (!connectPromise) {
		connectPromise = connectWithRetry();
	}

	return connectPromise;
}

export function getPrisma() {
	const client = initClient();
	if (client) {
		return client;
	}

	const error = new Error('Database is not configured or unavailable. Check server/.env.');
	error.statusCode = 503;
	throw error;
}

export async function waitForConnection() {
	const client = await getConnectPromise();
	if (!client) {
		console.warn('PostgreSQL is not available; server will continue but database operations may fail.');
	}
}

export async function getDatabaseHealth() {
	if (!DATABASE_URL) {
		return {
			configured: false,
			connected: false,
			provider: 'postgresql',
		};
	}

	try {
		const client = getPrisma();
		await client.$queryRaw`SELECT 1`;
		isConnected = true;
		return {
			configured: true,
			connected: true,
			provider: 'postgresql',
		};
	} catch (error) {
		isConnected = false;
		return {
			configured: true,
			connected: false,
			provider: 'postgresql',
			error: error.message,
		};
	}
}

export async function disconnectDb() {
	if (prisma) {
		await prisma.$disconnect();
	}
	if (pool) {
		await pool.end();
	}
}

void getConnectPromise();

export { pool, isConnected };
