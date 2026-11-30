// Credit notes are refunds, not payments.
//  1. creates invoice_payment
//  2. adds invoice.credit_reason
//  3. converts every old "credit note" (they recorded money received) into a
//     payment on its invoice, then removes the old credit note document.
// Safe to re-run: new credit notes always have a credit_reason, so only the
// old ones are converted.
// Run: node migrate_credit_notes_to_refunds.js
require('dotenv').config();
const sequelize = require('./config/database');
const Invoice = require('./NewModels/Invoice');
const InvoiceLine = require('./NewModels/InvoiceLine');
const InvoicePayment = require('./NewModels/InvoicePayment');

async function tableExists(tableName) {
  const [rows] = await sequelize.query(
    `SELECT TABLE_NAME FROM INFORMATION_SCHEMA.TABLES
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = :tableName`,
    { replacements: { tableName } }
  );
  return rows.length > 0;
}

async function columnExists(table, column) {
  const [rows] = await sequelize.query(
    `SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = :table AND COLUMN_NAME = :column`,
    { replacements: { table, column } }
  );
  return rows.length > 0;
}

async function main() {
  await sequelize.authenticate();

  if (!(await tableExists('invoice_payment'))) {
    console.log('creating: invoice_payment');
    await InvoicePayment.sync({ force: false, alter: false });
  } else {
    console.log('exists: invoice_payment');
  }

  if (!(await columnExists('invoice', 'credit_reason'))) {
    console.log('adding: invoice.credit_reason');
    await sequelize.query(
      'ALTER TABLE `invoice` ADD COLUMN `credit_reason` VARCHAR(512) NULL AFTER `credits_invoice_id`'
    );
  } else {
    console.log('exists: invoice.credit_reason');
  }

  const legacy = await Invoice.findAll({
    where: { status: 'Credit note', credit_reason: null },
    order: [['invoice_id', 'ASC']],
  });
  console.log(`legacy credit notes to convert: ${legacy.length}`);

  for (const note of legacy) {
    await sequelize.transaction(async (transaction) => {
      const amount = Math.abs(Number(note.grand_total || 0));
      if (note.credits_invoice_id && amount > 0) {
        const when = note.issued_at || note.created_at || new Date();
        await InvoicePayment.create(
          {
            invoice_id: note.credits_invoice_id,
            amount,
            received_on: new Date(when).toISOString().slice(0, 10),
            method: null,
            reference: `Migrated from ${note.invoice_no}`,
            recorded_by: note.issued_by || null,
          },
          { transaction }
        );
      }
      await InvoiceLine.destroy({
        where: { invoice_id: note.invoice_id },
        transaction,
      });
      await note.destroy({ transaction });
      console.log(`converted ${note.invoice_no} -> payment of ${amount}`);
    });
  }
  console.log('done');
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => sequelize.close());
