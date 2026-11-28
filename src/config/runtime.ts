export const DEMO_MODE = import.meta.env.VITE_PROGUARD_DEMO_MODE !== 'false';

export const MARKET_DATA_LABEL = DEMO_MODE ? 'SIMULATED DATA' : 'LIVE DATA';
