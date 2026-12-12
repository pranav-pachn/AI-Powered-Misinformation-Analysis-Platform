import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import { OAuth2Client } from 'google-auth-library';
import { getPrisma } from '../config/db.js';

const JWT_SECRET = process.env.JWT_SECRET || 'your_jwt_secret_key_change_in_production';
const GOOGLE_CLIENT_ID = process.env.GOOGLE_CLIENT_ID;
const googleClient = GOOGLE_CLIENT_ID ? new OAuth2Client(GOOGLE_CLIENT_ID) : null;

function validateEmail(email) {
  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  return emailRegex.test(email);
}

function validatePassword(password) {
  return password.length >= 6;
}

function serializeUser(user) {
  return {
    id: user.id,
    username: user.username,
    email: user.email,
  };
}

export async function register(req, res, next) {
  try {
    const { username, email, password, confirmPassword } = req.body;

    // Validation
    if (!username || !email || !password || !confirmPassword) {
      const error = new Error('All fields are required.');
      error.statusCode = 400;
      throw error;
    }

    if (username.length < 3 || username.length > 50) {
      const error = new Error('Username must be between 3 and 50 characters.');
      error.statusCode = 400;
      throw error;
    }

    if (!validateEmail(email)) {
      const error = new Error('Invalid email format.');
      error.statusCode = 400;
      throw error;
    }

    if (!validatePassword(password)) {
      const error = new Error('Password must be at least 6 characters.');
      error.statusCode = 400;
      throw error;
    }

    if (password !== confirmPassword) {
      const error = new Error('Passwords do not match.');
      error.statusCode = 400;
      throw error;
    }

    const prisma = getPrisma();
    const existingUser = await prisma.user.findFirst({
      where: {
        OR: [{ email }, { username }],
      },
    });

    if (existingUser) {
      const error = new Error('Email or username already registered.');
      error.statusCode = 409;
      throw error;
    }

    const hashedPassword = await bcrypt.hash(password, 10);
    const user = await prisma.user.create({
      data: {
        username,
        email,
        password: hashedPassword,
      },
    });

    const token = jwt.sign(
      { userId: user.id, username: user.username, email: user.email },
      JWT_SECRET,
      { expiresIn: '7d' }
    );

    res.status(201).json({
      message: 'User registered successfully.',
      token,
      user: serializeUser(user),
    });
  } catch (error) {
    next(error);
  }
}

export async function login(req, res, next) {
  try {
    const { email, password } = req.body;

    // Validation
    if (!email || !password) {
      const error = new Error('Email and password are required.');
      error.statusCode = 400;
      throw error;
    }

    const prisma = getPrisma();
    const user = await prisma.user.findUnique({
      where: { email },
    });

    if (!user) {
      const error = new Error('Invalid email or password.');
      error.statusCode = 401;
      throw error;
    }

    const isPasswordValid = await bcrypt.compare(password, user.password || '');

    if (!isPasswordValid) {
      const error = new Error('Invalid email or password.');
      error.statusCode = 401;
      throw error;
    }

    const token = jwt.sign(
      { userId: user.id, username: user.username, email: user.email },
      JWT_SECRET,
      { expiresIn: '7d' }
    );

    res.json({
      message: 'Login successful.',
      token,
      user: serializeUser(user),
    });
  } catch (error) {
    next(error);
  }
}

export async function verifyToken(req, res, next) {
  try {
    const token = req.headers.authorization?.split(' ')[1];

    if (!token) {
      const error = new Error('No token provided.');
      error.statusCode = 401;
      throw error;
    }

    const decoded = jwt.verify(token, JWT_SECRET);
    res.json({ valid: true, user: decoded });
  } catch (error) {
    const err = new Error('Invalid or expired token.');
    err.statusCode = 401;
    next(err);
  }
}

export async function googleLogin(req, res, next) {
  try {
    const { credential } = req.body;

    if (!credential) {
      const error = new Error('Google credential is required.');
      error.statusCode = 400;
      throw error;
    }

    if (!googleClient || !GOOGLE_CLIENT_ID) {
      return res.status(503).json({
        message: 'Google login is not configured on the server.',
      });
    }

    const ticket = await googleClient.verifyIdToken({
      idToken: credential,
      audience: GOOGLE_CLIENT_ID,
    });

    const payload = ticket.getPayload();
    const email = payload?.email;
    const googleId = payload?.sub;
    const name = payload?.name || (email ? email.split('@')[0] : 'Google User');

    if (!email || !googleId) {
      const error = new Error('Invalid Google token.');
      error.statusCode = 400;
      throw error;
    }

    const prisma = getPrisma();
    let user = await prisma.user.findUnique({
      where: { email },
    });

    if (!user) {
      let username = name;
      if (username.length < 3) {
        username = email.split('@')[0];
      }
      if (username.length > 50) {
        username = username.slice(0, 50);
      }

      const existingUsername = await prisma.user.findUnique({
        where: { username },
      });
      if (existingUsername) {
        const suffix = `_${googleId.slice(-6)}`;
        username = `${username.slice(0, 50 - suffix.length)}${suffix}`;
      }

      const passwordHash = await bcrypt.hash(googleId + JWT_SECRET, 10);

      user = await prisma.user.create({
        data: {
          username,
          email,
          password: passwordHash,
        },
      });
    }

    const token = jwt.sign(
      { userId: user.id, username: user.username, email: user.email },
      JWT_SECRET,
      { expiresIn: '7d' }
    );

    res.json({
      message: 'Login with Google successful.',
      token,
      user: serializeUser(user),
    });
  } catch (error) {
    next(error);
  }
}
