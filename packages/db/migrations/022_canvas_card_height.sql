-- A card's height when an editor resized it; NULL keeps today's content-fitted card.
ALTER TABLE product_canvas_cards ADD COLUMN h REAL;
