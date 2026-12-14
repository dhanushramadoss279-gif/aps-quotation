import { createContext, useContext } from 'react';
import type { Who } from '../api';

/** The logged-in account. The role only decides what is shown; the server checks it on every delete. */
export const AuthContext = createContext<Who>({ username: '', role: 'user' });
export const useAuth = () => { const who = useContext(AuthContext); return { ...who, isAdmin: who.role === 'admin' }; };
