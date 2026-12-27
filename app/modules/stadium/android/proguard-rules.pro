# Expo makes this view by reflection. Its own rules only keep the constructors of an ExpoView, so
# without this line the release build crashes when it opens.
-keepclassmembers class live.hyperfluid.stadium.StandsView {
  public <init>(android.content.Context);
}
