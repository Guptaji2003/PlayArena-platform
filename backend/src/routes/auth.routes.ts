import { Router } from 'express';
import { getCurrentAuthUser, login, register } from '../controllers/auth.controller';
import { authenticate, createAuthRateLimiter } from '../middleware/auth';

const router = Router();

const registerRateLimiter = createAuthRateLimiter({
  windowMs: 15 * 60 * 1000,
  maxFailures: 5,
  maxRequests: 50,
  keyPrefix: 'auth:register',
});

const loginRateLimiter = createAuthRateLimiter({
  windowMs: 15 * 60 * 1000,
  maxFailures: 5,
  maxRequests: 50,
  keyPrefix: 'auth:login',
});

router.post('/register', registerRateLimiter, register);
router.post('/login', loginRateLimiter, login);
router.get('/me', authenticate, getCurrentAuthUser);

export default router;

