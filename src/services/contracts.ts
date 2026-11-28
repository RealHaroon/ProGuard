import type {
  CopierAccountResult,
  EconomicEvent,
  OrderRequest,
  RiskLevel,
  TradingAccount,
} from '../engine/types.ts';
import type { CopierTemplateContext } from '../engine/copierAndDiscipline.ts';

export interface Repository<TEntity, TId = string> {
  get(id: TId): Promise<TEntity | null>;
  list(): Promise<TEntity[]>;
  save(entity: TEntity): Promise<void>;
  remove(id: TId): Promise<void>;
}

export interface RiskService {
  evaluateTick(account: TradingAccount, marketPrice: number): {
    updated: TradingAccount;
    triggeredAutoClose: boolean;
    level: RiskLevel;
    usageData: {
      drawdown: number;
      daily: number;
      worst: number;
      worstName: 'drawdown' | 'daily';
      roomDollars: number;
    };
  };
  evaluateOrder(input: {
    order: OrderRequest;
    accounts: TradingAccount[];
    events: EconomicEvent[];
    killSwitchLocked: boolean;
    nowIso: string;
    marketPrice: number;
    symbolPrices?: Record<string, number>;
    templateContext?: CopierTemplateContext;
  }): { results: CopierAccountResult[]; updatedAccounts: TradingAccount[] };
}

export interface OrderService<TRequest, TResult, TFlattenResult> {
  execute(request: TRequest): Promise<TResult>;
  flatten(): Promise<TFlattenResult>;
}

export interface BrokerAdapter<TConnection, TOrder, TExecution, TFlatten, TReport> {
  connect(config: TConnection): Promise<unknown>;
  executeOrder(request: TOrder): Promise<TExecution>;
  flattenAll(options?: TFlatten): Promise<unknown>;
  runConformance(): Promise<TReport>;
}
