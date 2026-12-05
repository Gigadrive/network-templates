class NotesController < ApplicationController
  before_action :set_note, only: %i[show edit update destroy]

  def index
    @query = params[:q].to_s.strip.first(100)
    @page = [ params[:page].to_i, 1 ].max
    notes = Note.search(@query).newest_first.with_attached_files
      .offset((@page - 1) * Note::PER_PAGE).limit(Note::PER_PAGE + 1).to_a
    @more = notes.size > Note::PER_PAGE
    @notes = notes.first(Note::PER_PAGE)
  end

  def show
  end

  def new
    @note = Note.new
  end

  def create
    @note = Note.new(note_params)
    @note.attach_uploads(uploads)
    if @note.save
      redirect_to @note, notice: "Note saved."
    else
      render :new, status: :unprocessable_content
    end
  end

  def edit
  end

  def update
    @note.assign_attributes(note_params)
    @note.attach_uploads(uploads)
    if @note.save
      redirect_to @note, notice: "Note updated."
    else
      render :edit, status: :unprocessable_content
    end
  end

  def destroy
    @note.destroy
    redirect_to root_path, notice: "Note deleted."
  end

  private
    def set_note
      @note = Note.find(params[:id])
    end

    def note_params
      params.expect(note: %i[title body])
    end

    def uploads
      Array(params.dig(:note, :files)).select { |file| file.is_a?(ActionDispatch::Http::UploadedFile) }
    end
end
