const { DataTypes } = require("sequelize");
const sequelize = require("../config/database");
const ClientAnnexASubmission = require("./ClientAnnexASubmission");

const SubmissionCustomClause = sequelize.define(
  "SubmissionCustomClause",
  {
    clause_id: {
      type: DataTypes.INTEGER,
      autoIncrement: true,
      primaryKey: true,
    },
    submission_id: {
      type: DataTypes.INTEGER,
      allowNull: false,
      references: {
        model: ClientAnnexASubmission,
        key: "submission_id",
      },
      onDelete: "CASCADE",
    },
    part: {
      type: DataTypes.ENUM("Main", "AnnexA", "AnnexB"),
      allowNull: false,
    },
    anchor_section_key: {
      type: DataTypes.STRING(64),
      allowNull: true,
    },
    title: {
      type: DataTypes.STRING(500),
      allowNull: false,
    },
    body: {
      type: DataTypes.TEXT,
      allowNull: false,
    },
    client_temp_code: {
      type: DataTypes.STRING(32),
      allowNull: false,
      defaultValue: "C1",
    },
    source: {
      type: DataTypes.STRING(16),
      allowNull: false,
      defaultValue: "client",
      comment: "Who added the clause: client or indothai",
    },
    status: {
      type: DataTypes.ENUM("pending", "approved", "declined", "withdrawn"),
      allowNull: false,
      defaultValue: "pending",
    },
    final_number: {
      type: DataTypes.STRING(64),
      allowNull: true,
    },
    admin_title: {
      type: DataTypes.STRING(500),
      allowNull: true,
      comment: "IndoThai's edited title; the client's original title stays in title",
    },
    admin_body: {
      type: DataTypes.TEXT,
      allowNull: true,
    },
    decline_reason: {
      type: DataTypes.TEXT,
      allowNull: true,
    },
    decided_by: {
      type: DataTypes.INTEGER,
      allowNull: true,
    },
    decided_at: {
      type: DataTypes.DATE,
      allowNull: true,
    },
  },
  {
    tableName: "submission_custom_clauses",
    timestamps: true,
    createdAt: "created_at",
    updatedAt: "updated_at",
    indexes: [
      { fields: ["submission_id"], name: "idx_custom_clauses_submission" },
      { fields: ["status"], name: "idx_custom_clauses_status" },
    ],
  },
);

SubmissionCustomClause.belongsTo(ClientAnnexASubmission, {
  foreignKey: "submission_id",
  as: "submission",
});

ClientAnnexASubmission.hasMany(SubmissionCustomClause, {
  foreignKey: "submission_id",
  as: "customClauses",
});

module.exports = SubmissionCustomClause;
