// Проверка сессии и разделение прав репетитора и ученика.
import { verifySession, readCookie } from './session.js';

// При входе по паролю репетитор один (id=1). Для учеников дополнительно
// проверяем, что аккаунт существует и пароль с момента входа не менялся.
export function sessionAuth({ sessionSecret, getStudentSession = () => undefined, devMode = false }) {
  return (req, res, next) => {
    const session = sessionSecret ? verifySession(readCookie(req), sessionSecret) : null;
    if (session?.role === 't') {
      req.tutorId = 1;
      return next();
    }
    if (session?.role === 's') {
      const student = getStudentSession(session.id);
      if (student && student.session_version === session.version) {
        req.studentId = session.id;
        return next();
      }
    }

    if (devMode) {
      req.tutorId = 1;
      return next();
    }
    res.status(401).json(sessionSecret
      ? { error: 'Нужно войти', login: true }
      : { error: 'Вход по паролю не настроен' });
  };
}

export function requireTutor(req, res, next) {
  if (req.tutorId) return next();
  res.status(403).json({ error: 'Доступно только репетитору' });
}

export function requireStudent(req, res, next) {
  if (req.studentId) return next();
  res.status(403).json({ error: 'Доступно только ученику' });
}
