class CreateNotes < ActiveRecord::Migration[8.1]
  def change
    create_table :notes do |t|
      t.string :title, null: false
      t.text :body
      t.timestamps

      t.index :created_at
    end
  end
end
