import { evaluateCopierOrder } from '../engine/copierAndDiscipline.ts';
import { stepAccountOnTick } from '../engine/riskEngine.ts';
import type { RiskService } from './contracts.ts';

class DefaultRiskService implements RiskService {
  evaluateTick = stepAccountOnTick;

  evaluateOrder(input: Parameters<RiskService['evaluateOrder']>[0]) {
    return evaluateCopierOrder(
      input.order,
      input.accounts,
      input.events,
      input.killSwitchLocked,
      input.nowIso,
      input.marketPrice,
      input.symbolPrices,
      input.templateContext
    );
  }
}

export const riskService: RiskService = new DefaultRiskService();
