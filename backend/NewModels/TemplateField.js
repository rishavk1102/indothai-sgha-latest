const { DataTypes } = require("sequelize");
const sequelize = require("../config/database");

const TemplateField = sequelize.define(
  "TemplateField",
  {
    field_id: {
      type: DataTypes.INTEGER,
      autoIncrement: true,
      primaryKey: true,
    },
    slug: {
      type: DataTypes.STRING(128),
      allowNull: false,
      unique: true,
    },
    label: {
      type: DataTypes.STRING(255),
      allowNull: false,
    },
    value_type: {
      type: DataTypes.ENUM(
        "text",
        "number",
        "amount",
        "percentage",
        "date",
        "reserved",
      ),
      allowNull: false,
      defaultValue: "text",
    },
    value_source: {
      type: DataTypes.ENUM("default", "company_pricing", "submission", "system"),
      allowNull: false,
      defaultValue: "default",
    },
    default_value: {
      type: DataTypes.TEXT,
      allowNull: true,
    },
    is_reserved: {
      type: DataTypes.BOOLEAN,
      allowNull: false,
      defaultValue: false,
    },
    template_year: {
      type: DataTypes.INTEGER,
      allowNull: true,
      comment: "Optional year scope; null = global",
    },
  },
  {
    tableName: "template_fields",
    timestamps: true,
    createdAt: "created_at",
    updatedAt: "updated_at",
    indexes: [
      { unique: true, fields: ["slug"], name: "uniq_template_fields_slug" },
      { fields: ["template_year"], name: "idx_template_fields_year" },
    ],
  },
);

module.exports = TemplateField;
