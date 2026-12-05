# Active Storage's own tables, as `bin/rails active_storage:install` writes
# them, with `integer` in place of `bigint`. SQLite stores both as the same
# 64-bit integer, and the libSQL adapter only reads `integer` columns back as
# numbers.
class CreateActiveStorageTables < ActiveRecord::Migration[8.1]
  def change
    create_table :active_storage_blobs do |t|
      t.string   :key,          null: false
      t.string   :filename,     null: false
      t.string   :content_type
      t.text     :metadata
      t.string   :service_name, null: false
      t.integer  :byte_size,    null: false
      t.string   :checksum
      t.datetime :created_at,   null: false

      t.index [ :key ], unique: true
    end

    create_table :active_storage_attachments do |t|
      t.string     :name,   null: false
      t.references :record, null: false, polymorphic: true, index: false, type: :integer
      t.references :blob,   null: false, type: :integer, foreign_key: { to_table: :active_storage_blobs }
      t.datetime   :created_at, null: false

      t.index [ :record_type, :record_id, :name, :blob_id ], name: :index_active_storage_attachments_uniqueness, unique: true
    end

    create_table :active_storage_variant_records do |t|
      t.belongs_to :blob, null: false, index: false, type: :integer, foreign_key: { to_table: :active_storage_blobs }
      t.string :variation_digest, null: false

      t.index [ :blob_id, :variation_digest ], name: :index_active_storage_variant_records_uniqueness, unique: true
    end
  end
end
