import { createContext, useContext, type ReactNode } from 'react';
import { DEMO_MODE, MARKET_DATA_LABEL } from '../config/runtime.ts';

interface DemoSafetyContextValue {
  demoMode: boolean;
  marketDataLabel: string;
  liveExecutionBlocked: boolean;
}

const DemoSafetyContext = createContext<DemoSafetyContextValue | null>(null);

export function DemoSafetyProvider({ children }: { children: ReactNode }) {
  return (
    <DemoSafetyContext.Provider
      value={{
        demoMode: DEMO_MODE,
        marketDataLabel: MARKET_DATA_LABEL,
        liveExecutionBlocked: DEMO_MODE,
      }}
    >
      {children}
    </DemoSafetyContext.Provider>
  );
}

export function useDemoSafety(): DemoSafetyContextValue {
  const value = useContext(DemoSafetyContext);
  if (!value) throw new Error('useDemoSafety must be used inside DemoSafetyProvider.');
  return value;
}
