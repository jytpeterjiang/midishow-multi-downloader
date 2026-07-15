midishow油猴脚本升级批量下载功能任务描述：

当前脚本仅仅支持用户到选定的音乐页面（已登录状态），然后点击播放按钮才开始下载，这样效率低下，同时没有一个UI界面，对于用户来说非常不友好。

对于midishow网站，它提供了高级的搜索功能，用户可以借此转移到网站返回的搜索结果页面上，于是我希望这个脚本可以在这个搜索结果页面上就进行工作，一键获取所有的结果到列表给用户看，然后用户可以选择性的下载或直接一键打包下载，这样用户更加友好，同时效率更高。

现在，让我我举一些基础的例子来让你更好地理解网站细节：

[www.midishow.com/search/result?q=animenz&amp;page=1](https://www.midishow.com/search/result?q=animenz&page=1)

以上为最基础的关键词搜索”animenz“并定位到第一页对应的链接

下面我将简要展示一下获取链接与名称的关键HTML代码位置

![1](image/task_v2/1.png)

在这里，你可以获取到第一个返回的结果链接：[www.midishow.com/midi/lisa-piano-suite-animenz-midi-download-122177](https://www.midishow.com/midi/lisa-piano-suite-animenz-midi-download-122177)

同时获取到这个曲目的名称：`LiSA - Piano Suite (Animenz)`

类似的，返回的搜索结果下方还有许多类似的块，你都可以仿照上面的方式获取

![2](image/task_v2/2.png)

接着访问下一页，只需要将page参数改为对应的页数即可，例如访问第二页

[www.midishow.com/search/result?q=animenz&amp;page=2](https://www.midishow.com/search/result?q=animenz&page=2)

这样你就可以完成逐页获取曲目链接与标题的任务了

同时，midishow也提供高级搜索功能

[www.midishow.com/search/result?q=user%3AZygarde+animenz&amp;page=1](https://www.midishow.com/search/result?q=user%3AZygarde+animenz&page=1)

以上链接为一个用户在搜索框输入“user:Zygarde animenz”后并跳转到第一页对应的链接，用户想下载Zygarde这名作者下关键词为animenz的作品

![3](image/task_v2/3.png)

如图，同样的，你可以获取该页所有作品的链接与标题并指定page参数来实现翻页

接着可以根据用户选定的曲目，当用户确定下载这些曲目时，自动跳转到指定网站，自动执行点击播放，并开始批量下载打包等，进而实现该功能
