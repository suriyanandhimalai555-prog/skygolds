/**
 * Migration 007 — Add address field to users table.
 *
 * @param {import('node-pg-migrate').MigrationBuilder} pgm
 */
exports.up = (pgm) => {
  pgm.addColumn("users", {
    address: { type: "text", notNull: false },
  });
};

exports.down = (pgm) => {
  pgm.dropColumn("users", "address");
};
