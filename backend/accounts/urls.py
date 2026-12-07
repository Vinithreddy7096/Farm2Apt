from django.urls import path

from . import views

urlpatterns = [
    path("auth/csrf/", views.csrf_cookie),
    path("auth/login/", views.sign_in),
    path("auth/logout/", views.sign_out),
    path("auth/auth0/", views.auth0_sign_in),
    path("auth/workspaces/<slug:workspace>/login/", views.sign_in),
    path("auth/workspaces/<slug:workspace>/auth0/", views.auth0_sign_in),
    path("me/", views.me),
]
