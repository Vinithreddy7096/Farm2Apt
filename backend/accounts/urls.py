from django.urls import path

from . import views

urlpatterns = [
    path("auth/csrf/", views.csrf_cookie),
    path("auth/login/", views.sign_in),
    path("auth/logout/", views.sign_out),
    path("me/", views.me),
]
