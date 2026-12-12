import express from 'express';
import { register, login, verifyToken, googleLogin } from '../controllers/authController.js';
import { validateRequest } from '../middleware/validateRequest.js';
import { registerSchema, loginSchema, googleLoginSchema } from '../validation/schemas.js';

const router = express.Router();

router.post('/register', validateRequest({ body: registerSchema }), register);
router.post('/login', validateRequest({ body: loginSchema }), login);
router.post('/google', validateRequest({ body: googleLoginSchema }), googleLogin);
router.get('/verify', verifyToken);

export default router;
