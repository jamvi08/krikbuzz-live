require 'fileutils'

# The sounds of the crowd come from the website, so there is only one copy of them in git. A pod can
# only take files from its own folder: they are copied here every time the pods are installed.
FileUtils.rm_rf(File.join(__dir__, 'crowd'))
FileUtils.cp_r(File.expand_path('../../../../web/public/crowd', __dir__), File.join(__dir__, 'crowd'))

Pod::Spec.new do |s|
  s.name = 'KrikbuzzStadium'
  s.version = '1.0.0'
  s.summary = 'The night match on the scoreboard, and what it sounds like'
  s.homepage = 'https://hyperfluid.live'
  s.license = 'UNLICENSED'
  s.author = 'Krikbuzz Live'
  s.source = { git: '' }
  s.platforms = { ios: '16.4' }
  s.swift_version = '5.9'
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.source_files = '*.swift'
  s.resource_bundles = { 'KrikbuzzCrowd' => ['crowd/*.mp3'] }
end
