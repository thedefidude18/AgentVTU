CREATE INDEX IF NOT EXISTS airtime_orders_wallet_day_idx
  ON airtime_orders (wallet_address, cap_day, status);
