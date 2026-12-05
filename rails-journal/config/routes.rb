Rails.application.routes.draw do
  root "notes#index"

  resources :notes, except: :index
  resources :attachments, only: %i[show destroy], path: "files"

  get "sign-in", to: "sessions#new", as: :sign_in
  post "sign-in", to: "sessions#create"
  delete "sign-out", to: "sessions#destroy", as: :sign_out

  get "up" => "rails/health#show", as: :rails_health_check
end
