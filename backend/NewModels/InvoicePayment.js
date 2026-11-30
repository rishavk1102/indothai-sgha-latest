const { DataTypes } = require('sequelize');
const sequelize = require('../config/database');
const Invoice = require('./Invoice');

/** Money the client has paid against an Issued invoice. */
const InvoicePayment = sequelize.define(
  'InvoicePayment',
  {
    payment_id: {
      type: DataTypes.INTEGER,
      autoIncrement: true,
      primaryKey: true,
    },
    invoice_id: {
      type: DataTypes.INTEGER,
      allowNull: false,
      references: {
        model: Invoice,
        key: 'invoice_id',
      },
      onDelete: 'CASCADE',
    },
    amount: {
      type: DataTypes.DECIMAL(14, 2),
      allowNull: false,
    },
    received_on: {
      type: DataTypes.DATEONLY,
      allowNull: false,
    },
    method: {
      type: DataTypes.STRING(32),
      allowNull: true,
    },
    reference: {
      type: DataTypes.STRING(128),
      allowNull: true,
    },
    recorded_by: {
      type: DataTypes.INTEGER,
      allowNull: true,
    },
  },
  {
    tableName: 'invoice_payment',
    timestamps: true,
    createdAt: 'created_at',
    updatedAt: 'updated_at',
    indexes: [{ fields: ['invoice_id'] }],
  }
);

Invoice.hasMany(InvoicePayment, {
  foreignKey: 'invoice_id',
  as: 'payments',
  onDelete: 'CASCADE',
});
InvoicePayment.belongsTo(Invoice, {
  foreignKey: 'invoice_id',
  as: 'invoice',
});

module.exports = InvoicePayment;
