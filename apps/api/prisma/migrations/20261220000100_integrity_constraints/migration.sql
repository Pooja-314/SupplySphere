-- Business integrity rules Prisma's schema language cannot express.

-- Stock ledger is append-only. Corrections are REVERSAL rows (compensating entries).
CREATE OR REPLACE FUNCTION stock_ledger_immutable() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'StockLedger is immutable: % blocked on row %', TG_OP, OLD.id USING ERRCODE = 'P0001';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER stock_ledger_no_update BEFORE UPDATE OR DELETE ON "StockLedger"
  FOR EACH ROW EXECUTE FUNCTION stock_ledger_immutable();

ALTER TABLE "StockLedger" ADD CONSTRAINT "StockLedger_qty_nonzero" CHECK (qty <> 0);
ALTER TABLE "StockBalance" ADD CONSTRAINT "StockBalance_onHand_nonneg" CHECK ("onHand" >= 0);
ALTER TABLE "StockBalance" ADD CONSTRAINT "StockBalance_reserved_range" CHECK (reserved >= 0 AND reserved <= "onHand");
ALTER TABLE "StockReservation" ADD CONSTRAINT "StockReservation_qty_pos" CHECK (qty > 0);
ALTER TABLE "PurchaseOrderLine" ADD CONSTRAINT "PurchaseOrderLine_qty_pos" CHECK (qty > 0 AND "unitPrice" >= 0);
ALTER TABLE "PurchaseOrderLine" ADD CONSTRAINT "PurchaseOrderLine_received_range" CHECK ("receivedQty" >= 0 AND "receivedQty" <= qty);
ALTER TABLE "GoodsReceiptLine" ADD CONSTRAINT "GoodsReceiptLine_qty_range" CHECK ("receivedQty" > 0 AND "rejectedQty" >= 0 AND "rejectedQty" <= "receivedQty");
ALTER TABLE "BomComponent" ADD CONSTRAINT "BomComponent_qty_pos" CHECK (qty > 0 AND "scrapPct" >= 0 AND "scrapPct" < 100);
ALTER TABLE "WorkOrder" ADD CONSTRAINT "WorkOrder_qty_pos" CHECK (qty > 0 AND "producedQty" >= 0 AND "scrapQty" >= 0 AND "plannedEnd" >= "plannedStart");
ALTER TABLE "CustomerOrder" ADD CONSTRAINT "CustomerOrder_qty_range" CHECK (qty > 0 AND "dispatchedQty" >= 0 AND "dispatchedQty" <= qty);
ALTER TABLE "Dispatch" ADD CONSTRAINT "Dispatch_qty_pos" CHECK (qty > 0);
ALTER TABLE "WorkCenter" ADD CONSTRAINT "WorkCenter_capacity_pos" CHECK ("capacityPerDay" > 0);
ALTER TABLE "UnitConversion" ADD CONSTRAINT "UnitConversion_factor_pos" CHECK (factor > 0);
ALTER TABLE "Supplier" ADD CONSTRAINT "Supplier_scores_range" CHECK ("qualityRating" BETWEEN 0 AND 100 AND "deliveryReliability" BETWEEN 0 AND 100 AND "performanceScore" BETWEEN 0 AND 100 AND "leadTimeDays" >= 0);
