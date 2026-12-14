const { DataTypes } = require('sequelize');
const sequelize = require('../config/database');
const Client_Registration = require('../Models/Client_Registration');

/**
 * Server-persisted New SGHA wizard draft (multi-airport payload JSON).
 * Replaces session-only drafts for login resume / multi-device.
 */
const SghaDraft = sequelize.define(
  'SghaDraft',
  {
    draft_id: {
      type: DataTypes.INTEGER,
      autoIncrement: true,
      primaryKey: true,
    },
    client_registration_id: {
      type: DataTypes.INTEGER,
      allowNull: false,
      references: {
        model: Client_Registration,
        key: 'client_registration_id',
      },
      onDelete: 'CASCADE',
    },
    title: {
      type: DataTypes.STRING(255),
      allowNull: true,
    },
    payload: {
      type: DataTypes.JSON,
      allowNull: false,
      comment:
        'selectedCities, formData, templateYear/Name, agreementIndex, annexAStates, progress, etc.',
    },
    current_step: {
      type: DataTypes.STRING(64),
      allowNull: false,
      defaultValue: 'wizard-airport',
    },
    wizard_step: {
      type: DataTypes.INTEGER,
      allowNull: true,
      defaultValue: 1,
    },
    status: {
      type: DataTypes.ENUM('Draft', 'Submitted', 'Abandoned'),
      allowNull: false,
      defaultValue: 'Draft',
    },
  },
  {
    tableName: 'sgha_drafts',
    timestamps: true,
    createdAt: 'created_at',
    updatedAt: 'updated_at',
  }
);

module.exports = SghaDraft;
