-- New kinds of stock change for deliveries. On their own because Postgres needs these
-- saved before the next file can use them.
alter type app.stock_kind add value if not exists 'LOADED';    -- left the store on a delivery
alter type app.stock_kind add value if not exists 'RETURNED';  -- the customer sent it back
alter type app.stock_kind add value if not exists 'UNLOADED';  -- the delivery was cancelled before it went
