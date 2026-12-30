'use client';

import { AuthProvider, useAuth } from '../lib/auth-context';
import { isOpsRole } from '../lib/types';
import { LoginScreen } from './login-screen';
import { Workspace } from './workspace';

function Gate() {
  const { session } = useAuth();

  if (session && isOpsRole(session.user.role)) {
    return <Workspace />;
  }
  return <LoginScreen />;
}

export function BackOfficeApp() {
  return (
    <AuthProvider>
      <Gate />
    </AuthProvider>
  );
}
