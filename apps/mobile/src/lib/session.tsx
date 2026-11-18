import type { Session } from '@supabase/supabase-js';
import { useQueryClient } from '@tanstack/react-query';
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';

import { unregisterPush } from './push';
import { signOut as supabaseSignOut, supabase } from './supabase';

type SessionState = {
  session: Session | null;
  /** False until the stored session has been read — avoids a sign-in flash. */
  ready: boolean;
  /** True after a password-recovery link: show "choose a new password". */
  recovering: boolean;
  setRecovering: (v: boolean) => void;
  signOut: () => Promise<void>;
};

const Ctx = createContext<SessionState | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const [session, setSession] = useState<Session | null>(null);
  const [ready, setReady] = useState(false);
  const [recovering, setRecovering] = useState(false);

  useEffect(() => {
    supabase.auth
      .getSession()
      .then(({ data }) => setSession(data.session))
      .finally(() => setReady(true));
    const { data } = supabase.auth.onAuthStateChange((event, next) => {
      setSession(next);
      if (event === 'PASSWORD_RECOVERY') setRecovering(true);
      if (event === 'SIGNED_OUT') qc.clear();
    });
    return () => data.subscription.unsubscribe();
  }, [qc]);

  const signOut = async () => {
    await unregisterPush();
    await supabaseSignOut();
  };

  return (
    <Ctx.Provider value={{ session, ready, recovering, setRecovering, signOut }}>{children}</Ctx.Provider>
  );
}

export function useSession() {
  const v = useContext(Ctx);
  if (!v) throw new Error('useSession outside SessionProvider');
  return v;
}
